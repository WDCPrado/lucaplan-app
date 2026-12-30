import { STATEMENT_PAIR_DAYS } from "../../../domain/finance/bank-reconciliation.domain.ts"
import type { CreditKind, Direction, MovementStatus, TransactionOrigin } from "../../../domain/finance/finance.domain.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import {
  THIRD_PARTY_KIND,
  ThirdPartyMovementLockedError,
  type MovementClassification,
  type ThirdPartyChannel,
  type ThirdPartyEntry,
  type ThirdPartyEntryKind,
  type ThirdPartyFund,
  type ThirdPartyFundRepository,
  type ThirdPartyFundTx,
  type ThirdPartyMovement,
} from "../../../domain/finance/third-party-fund.domain.ts"
import { prisma } from "./client.ts"
import { sumMoney } from "../../../domain/finance/reimbursement.domain.ts"
import { Prisma } from "./generated/client.ts"
import { reimbursementTransaction } from "./reimbursement.infrastructure.ts"

const RECEIPT_PREFIX = "custody-receipt:"
const DAY = 86_400_000
const civil = (date: Date) => date.toISOString().slice(0, 10)
const at = (day: string) => new Date(`${day}T00:00:00Z`)

const withMovement = {
  transaction: { select: { transactionDate: true, description: true, origin: true } },
} satisfies Prisma.ThirdPartyEntryInclude

const movementLinks = {
  installmentPlanAsSource: { select: { id: true } },
  reimbursementsPaid: { select: { amount: true } },
  reimbursementsReceived: { select: { amount: true, creditAmount: true } },
} satisfies Prisma.TransactionInclude

type EntryRow = Prisma.ThirdPartyEntryGetPayload<{ include: typeof withMovement }>
type FundRow = Prisma.ThirdPartyFundGetPayload<{ include: { entries: { include: typeof withMovement } } }>
type MovementRow = Prisma.TransactionGetPayload<{ include: typeof movementLinks }>

function toEntry(row: EntryRow, currency: CurrencyCode): ThirdPartyEntry {
  const live = row.voidedAt ? null : row.transaction
  return {
    id: row.id,
    fundId: row.fundId,
    transactionId: row.transactionId,
    kind: row.kind as ThirdPartyEntryKind,
    amount: Money.of(row.amount.toString(), currency),
    date: civil(live?.transactionDate ?? row.date),
    description: live?.description ?? row.description,
    evidence: row.evidence,
    channel: row.channel as ThirdPartyChannel,
    origin: (row.transaction?.origin ?? null) as TransactionOrigin | null,
    createdAt: row.createdAt,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
  }
}

function toFund(row: FundRow): ThirdPartyFund {
  const currency = row.currency as CurrencyCode
  return {
    id: row.id,
    userId: row.userId,
    accountId: row.accountId,
    party: row.party,
    purpose: row.purpose,
    currency,
    createdAt: row.createdAt,
    entries: row.entries.map((entry) => toEntry(entry, currency)),
  }
}

function toMovement(row: MovementRow): ThirdPartyMovement {
  return {
    id: row.id,
    userId: row.userId,
    accountId: row.accountId,
    date: civil(row.transactionDate),
    description: row.description,
    amount: Money.of(row.amount.toString(), row.currency as CurrencyCode),
    direction: row.direction as Direction,
    status: row.status as MovementStatus,
    isInternal: row.isInternal,
    internalKind: row.internalKind,
    origin: row.generatedFromInstallment ? "system" : (row.origin as TransactionOrigin),
    creditKind: row.creditKind as CreditKind | null,
    categoryId: row.categoryId,
    incomeSourceId: row.incomeSourceId,
    reviewed: row.reviewed,
    recurring: !!row.recurringTemplateId,
    installment: !!row.installmentItemId || !!row.installmentPlanAsSource,
    reimbursed: sumMoney(
      [
        ...row.reimbursementsPaid.map((link) => Number(link.amount)),
        ...row.reimbursementsReceived.map((link) => Number(link.creditAmount ?? link.amount)),
      ],
      row.currency as CurrencyCode
    ),
  }
}

const entries = { include: withMovement, orderBy: { createdAt: "asc" } } satisfies Prisma.ThirdPartyFund$entriesArgs

export async function listThirdPartyFunds(db: Prisma.TransactionClient, where: Prisma.ThirdPartyFundWhereInput) {
  const rows = await db.thirdPartyFund.findMany({ where, include: { entries }, orderBy: { createdAt: "asc" } })
  return rows.map(toFund)
}

async function findMovement(db: Prisma.TransactionClient, userId: string, id: string) {
  const row = await db.transaction.findFirst({ where: { id, userId }, include: movementLinks })
  return row && toMovement(row)
}

function fundTx(db: Prisma.TransactionClient): ThirdPartyFundTx {
  return {
    async findMovement(userId, id) {
      await db.$queryRaw`SELECT id FROM "transaction" WHERE id = ${id} AND "userId" = ${userId} FOR UPDATE`
      return findMovement(db, userId, id)
    },
    async findAccount(userId, id) {
      const row = await db.financialAccount.findFirst({
        where: { id, userId },
        select: { id: true, userId: true, accountType: true, currency: true, status: true, bank: { select: { isActive: true } } },
      })
      return row && {
        id: row.id,
        userId: row.userId,
        accountType: row.accountType,
        currency: row.currency as CurrencyCode,
        active: row.status === "active" && row.bank.isActive,
      }
    },
    async findReceipt(accountId, key) {
      const row = await db.transaction.findUnique({
        where: { accountId_externalId: { accountId, externalId: RECEIPT_PREFIX + key } },
        include: { thirdPartyEntries: { where: { voidedAt: null }, include: withMovement } },
      })
      if (!row) return null
      const [entry] = row.thirdPartyEntries
      return {
        transactionId: row.id,
        entry: entry ? toEntry(entry, row.currency as CurrencyCode) : null,
        recordedDate: entry ? civil(entry.date) : null,
      }
    },
    async hasSimilarCredit(accountId, amount, date) {
      const window = STATEMENT_PAIR_DAYS * DAY
      return (await db.transaction.count({
        where: {
          accountId,
          direction: "credit",
          currency: amount.currency,
          amount: amount.toDecimalString(),
          status: { in: ["confirmed", "pending"] },
          transactionDate: { gte: new Date(+at(date) - window), lte: new Date(+at(date) + window) },
        },
      })) > 0
    },
    async createReceipt(input) {
      return toMovement(await db.transaction.create({
        data: {
          userId: input.userId,
          accountId: input.accountId,
          externalId: RECEIPT_PREFIX + input.key,
          transactionDate: at(input.date),
          description: input.description,
          amount: input.amount.toDecimalString(),
          currency: input.amount.currency,
          direction: "credit",
          status: "confirmed",
          origin: "receipt",
          reviewed: true,
        },
        include: movementLinks,
      }))
    },
    listFunds: (userId, accountId) => listThirdPartyFunds(db, { userId, accountId }),
    async findFund(userId, id) {
      return (await listThirdPartyFunds(db, { userId, id }))[0] ?? null
    },
    async createFund(input) {
      return toFund(await db.thirdPartyFund.create({ data: input, include: { entries } }))
    },
    async addEntry({ amount, date, previous, ...input }) {
      if (previous) await db.transaction.update({
        where: { id: input.transactionId, userId: input.userId },
        data: {
          isInternal: true,
          internalKind: THIRD_PARTY_KIND,
          creditKind: null,
          categoryId: null,
          incomeSourceId: null,
          reviewed: true,
        },
      })
      return toEntry(
        await db.thirdPartyEntry.create({
          data: { ...input, amount: amount.toDecimalString(), date: at(date), previous: previous ?? Prisma.JsonNull },
          include: withMovement,
        }),
        amount.currency
      )
    },
    async voidEntry(userId, entry, reason) {
      const row = await db.thirdPartyEntry.update({
        where: { id: entry.id, userId, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: reason },
        include: { transaction: true },
      })
      const movement = row.transaction
      if (!movement || row.kind === "spent") return
      const registered = movement.externalId?.startsWith(RECEIPT_PREFIX) ?? false
      const previous = row.previous as unknown as MovementClassification
      const [category, source] = await Promise.all([
        previous.categoryId && db.category.findFirst({ where: { id: previous.categoryId, userId, isActive: true }, select: { id: true } }),
        previous.incomeSourceId && db.incomeSource.findFirst({ where: { id: previous.incomeSourceId, userId }, select: { id: true } }),
      ])
      await db.transaction.update({
        where: { id: movement.id, userId },
        data: {
          isInternal: false,
          internalKind: null,
          creditKind: registered ? "income" : previous.creditKind,
          categoryId: category ? category.id : null,
          incomeSourceId: source ? source.id : null,
          reviewed: registered ? false : previous.reviewed,
          ...(movement.origin === "receipt" && registered && {
            status: "reversed",
            externalId: `${movement.externalId}:${entry.id}`,
          }),
        },
      })
    },
  }
}

export const thirdPartyFundRepository: ThirdPartyFundRepository = {
  listByUser: (userId) => listThirdPartyFunds(prisma, { userId }),
  findMovement: (userId, id) => findMovement(prisma, userId, id),
  transaction: (work) => reimbursementTransaction((db) => work(fundTx(db))),
}

export async function assertNoThirdPartyEntry(db: Prisma.TransactionClient, transactionId: string) {
  if (await db.thirdPartyEntry.count({ where: { transactionId, voidedAt: null } }))
    throw new ThirdPartyMovementLockedError()
}
