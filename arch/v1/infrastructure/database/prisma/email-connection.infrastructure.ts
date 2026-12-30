import { makeMailboxReadingStore } from "./mailbox-readings.infrastructure.ts"
import { integrationDeps } from "./integration-deps.ts"
import { openaiConfigured } from "../../http/ai/openai-config.ts"
import { openaiEmailReader, supportsLuna } from "../../http/ai/openai-email-reader.provider.ts"
import { numberHash } from "./transfer-identifiers.ts"
import { lockBank, readDirectory } from "./own-transfer.infrastructure.ts"
import { creditOwnTransfer, transferForEmail } from "./email-transfer.ts"
import { ownCreditEffect } from "../../../domain/finance/transfer-review.ts"
import { hasPendingDeletion } from "./data-deletion-pending.ts"
import { prisma } from "./client.ts"
import { Prisma, type Transaction } from "./generated/client.ts"
import {
  type BankMovementKey,
  decideEmailNotice,
  STATEMENT_PAIR_DAYS,
} from "../../../domain/finance/bank-reconciliation.domain.ts"
import { originalBankMovement } from "../../../domain/finance/reconciliation-original.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import type { BucketKind } from "../../../domain/finance/finance.domain.ts"
import {
  assertNewInstruments,
  hiddenAccountFor,
  instrumentFromExternalId,
  type PriorNotice,
} from "../../../domain/finance/email-source.ts"
import {
  ConnectionMethodConflictError,
  EmailConnectionNotFoundError,
  EmailSetupStateError,
  type ConnectionMethod,
  type ConnectionMethodRepository,
  type EmailBankLink,
  type EmailBankLinkPatch,
  type EmailBankLinkRepository,
  type EmailBankLinkWithMailbox,
  type EmailLinkStatus,
  type EmailMailbox,
  type EmailMailboxPatch,
  type EmailMailboxRepository,
  type EmailMailboxStatus,
  type EmailSourceStore,
  type NewEmailBankLink,
  type NewEmailMailbox,
} from "../../../domain/finance/email-connection.domain.ts"
import type {
  EmailConfirmPersistInput,
  EmailConnectionDeps,
  EmailSetupStore,
  EmailStoredAccount,
  EmailStoredBucket,
  ResolvedEmailMovement,
  ScanCache,
} from "../../../application/finance-use-cases/email-connection-use-cases.ts"
import { encryptSecret, EMAIL_PURPOSE } from "../../crypto/secret-crypto.ts"
import { makeEmailMailRouter } from "../../http/email/provider-registry.ts"
import { categorizePendingMovements } from "./categorize-pending.infrastructure.ts"
import { matchRecurringForImported } from "./match-recurring.ts"
import { runInstallmentsForImported } from "./run-installments.ts"
import { notifyImportedForSync, pushDeps } from "./push-deps.ts"
import { sendPushToUser } from "../../../application/notification-use-cases/push-use-cases.ts"
import { alignGlobalLimit } from "../../../application/finance-use-cases/follow-income.ts"
import { planDeps } from "./follow-income.infrastructure.ts"

function emailKinds(m: {
  direction: string
  isInternal: boolean
  internalKind?: string | null
}) {
  return {
    origin: "email",
    creditKind: null,
    internalKind: m.isInternal ? (m.internalKind ?? null) : null,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toMailbox(row: any): EmailMailbox {
  return {
    id: row.id,
    userId: row.userId,
    emailProvider: row.emailProvider,
    readingMode: row.readingMode === "both" || row.readingMode === "luna" ? row.readingMode : "rules",
    lunaSince: row.lunaSince ?? null,
    lunaContextSince: row.lunaContextSince ?? null,
    transfersSince: row.transfersSince ?? null,
    emailAddress: row.emailAddress,
    status: row.status as EmailMailboxStatus,
    createdAt: row.createdAt,
    deltaLink: row.deltaLink ?? null,
    subscriptionId: row.subscriptionId ?? null,
    subscriptionExpiresAt: row.subscriptionExpiresAt ?? null,
    lastSyncedAt: row.lastSyncedAt ?? null,
    lastError: row.lastError ?? null,
    discardedCount: row.discardedCount ?? 0,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toLink(row: any): EmailBankLink {
  return {
    id: row.id,
    mailboxId: row.mailboxId,
    userId: row.userId,
    bankProvider: row.bankProvider,
    label: row.label ?? null,
    bankId: row.bankId ?? null,
    status: row.status as EmailLinkStatus,
    createdAt: row.createdAt,
    sourceChangedAt: row.sourceChangedAt ?? null,
    suggestedMailboxId: row.suggestedMailboxId ?? null,
    suggestedSince: row.suggestedSince ?? null,
    replaySince: row.replaySince ?? null,
    skippedCount: row.skippedCount ?? 0,
    lastBalanceReconciledAt: row.lastBalanceReconciledAt ?? null,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toLinkWithMailbox(row: any): EmailBankLinkWithMailbox {
  return { ...toLink(row), mailbox: toMailbox(row.mailbox) }
}

export const emailMailboxRepository: EmailMailboxRepository & {
  listGmailByAddress(address: string): Promise<EmailMailbox[]>
} = {
  async listByUser(userId) {
    const rows = await prisma.emailMailbox.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    })
    return rows.map(toMailbox)
  },
  async findById(id) {
    const row = await prisma.emailMailbox.findUnique({ where: { id } })
    return row ? toMailbox(row) : null
  },
  async findByAddress(userId, emailAddress, emailProvider) {
    const row = await prisma.emailMailbox.findUnique({
      where: {
        userId_emailProvider_emailAddress: { userId, emailProvider, emailAddress },
      },
    })
    return row ? toMailbox(row) : null
  },
  async findBySubscriptionId(subscriptionId) {
    const row = await prisma.emailMailbox.findFirst({
      where: { subscriptionId },
    })
    return row ? toMailbox(row) : null
  },
  async listGmailByAddress(address) {
    const rows = await prisma.emailMailbox.findMany({
      where: {
        emailProvider: "gmail",
        subscriptionId: { not: null },
        emailAddress: { equals: address, mode: "insensitive" },
      },
    })
    return rows.map(toMailbox)
  },
  async listForSubscriptionRenewal(before) {
    const rows = await prisma.emailMailbox.findMany({
      where: {
        status: { in: ["active", "error"] },
        OR: [
          { subscriptionExpiresAt: null },
          { subscriptionExpiresAt: { lt: before } },
          {
            emailProvider: "gmail",
            subscriptionId: { startsWith: "gmail:" },
            NOT: { subscriptionId: { startsWith: "gmail:mailbox:" } },
          },
        ],
      },
    })
    return rows.map(toMailbox)
  },
  async create(input: NewEmailMailbox) {
    const { enc, iv } = encryptSecret(input.refreshToken, EMAIL_PURPOSE)
    const row = await prisma.emailMailbox.create({
      data: {
        userId: input.userId,
        emailProvider: input.emailProvider,
        emailAddress: input.emailAddress,
        refreshTokenEnc: enc,
        refreshTokenIv: iv,
      },
    })
    return toMailbox(row)
  },
  async update(id, patch: EmailMailboxPatch) {
    const { refreshToken, ...rest } = patch
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data: any = { ...rest }
    if (refreshToken) {
      const { enc, iv } = encryptSecret(refreshToken, EMAIL_PURPOSE)
      data.refreshTokenEnc = enc
      data.refreshTokenIv = iv
    }
    return toMailbox(await prisma.emailMailbox.update({ where: { id }, data }))
  },
  async delete(id) {
    const retained = await prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM email_mailbox WHERE id = ${id} FOR UPDATE`
      const deleted = await db.emailMailbox.deleteMany({
        where: { id, links: { none: {} } },
      })
      if (deleted.count) return false
      const updated = await db.emailMailbox.updateMany({
        where: { id },
        data: { subscriptionId: null, subscriptionExpiresAt: null },
      })
      return updated.count > 0
    })
    if (retained)
      throw new EmailSetupStateError(
        "Se vinculó otro banco mientras desconectabas el correo. El correo sigue conectado."
      )
  },
  async updateIfState(id, expected, patch) {
    const result = await prisma.emailMailbox.updateMany({
      where: { id, status: expected.status, lastError: expected.lastError },
      data: patch,
    })
    return result.count === 1
  },
}

export const emailBankLinkRepository: EmailBankLinkRepository = {
  async listByUser(userId) {
    const rows = await prisma.emailBankLink.findMany({
      where: { userId },
      include: { mailbox: true },
      orderBy: { createdAt: "asc" },
    })
    return rows.map(toLinkWithMailbox)
  },
  async listByMailbox(mailboxId) {
    const rows = await prisma.emailBankLink.findMany({
      where: { mailboxId },
      orderBy: { createdAt: "asc" },
    })
    return rows.map(toLink)
  },
  async findById(id) {
    const row = await prisma.emailBankLink.findUnique({
      where: { id },
      include: { mailbox: true },
    })
    return row ? toLinkWithMailbox(row) : null
  },
  async create(input: NewEmailBankLink) {
    const row = await prisma.emailBankLink.create({
      data: {
        mailboxId: input.mailboxId,
        userId: input.userId,
        bankProvider: input.bankProvider,
        label: input.label,
      },
    })
    return toLink(row)
  },
  async update(id, patch: EmailBankLinkPatch) {
    return toLink(
      await prisma.emailBankLink.update({ where: { id }, data: patch })
    )
  },
  async delete(id) {
    await prisma.emailBankLink.delete({ where: { id } })
  },
}

type MethodKey = Pick<EmailBankLink, "userId" | "bankProvider" | "mailboxId">

async function claimMethod(
  db: Prisma.TransactionClient,
  key: MethodKey,
  method: ConnectionMethod
) {
  const { count } = await db.bankConnectionMethod.createMany({
    data: [{ ...key, method }],
    skipDuplicates: true,
  })
  if (count) return
  const existing = await db.bankConnectionMethod.findUnique({
    where: { userId_bankProvider_mailboxId: key },
  })
  if (existing?.method !== method) throw new ConnectionMethodConflictError()
}

async function releaseIfUnused(
  db: Prisma.TransactionClient,
  key: MethodKey,
  method: ConnectionMethod
) {
  const remaining = await db.emailBankLink.findFirst({
    where: key,
    select: { id: true },
  })
  if (!remaining)
    await db.bankConnectionMethod.deleteMany({ where: { ...key, method } })
}

export const connectionMethodRepository: ConnectionMethodRepository = {
  async activeMethod(userId, bankProvider, mailboxId) {
    const row = await prisma.bankConnectionMethod.findUnique({
      where: {
        userId_bankProvider_mailboxId: { userId, bankProvider, mailboxId },
      },
    })
    return (row?.method as ConnectionMethod) ?? null
  },
  async claim(userId, bankProvider, mailboxId, method) {
    await claimMethod(prisma, { userId, bankProvider, mailboxId }, method)
  },
  async release(userId, bankProvider, mailboxId, method) {
    await releaseIfUnused(prisma, { userId, bankProvider, mailboxId }, method)
  },
}

function activeSource(userId: string, id: string, mailboxId: string) {
  return {
    id,
    userId,
    mailboxId,
    mailbox: { userId },
    status: "active",
    bankId: { not: null },
    bank: { userId },
  }
}

async function readSourceForUpdate(
  db: Prisma.TransactionClient,
  userId: string,
  linkId: string,
  mailboxId: string
) {
  await db.$queryRaw`
    SELECT id FROM email_bank_link
    WHERE id = ${linkId} AND "userId" = ${userId} AND "mailboxId" = ${mailboxId}
    FOR UPDATE`
  return db.emailBankLink.findFirst({
    where: activeSource(userId, linkId, mailboxId),
    select: {
      bankProvider: true,
      sourceChangedAt: true,
      suggestedMailboxId: true,
      suggestedSince: true,
    },
  })
}

export function makeEmailSourceStore(client = prisma): EmailSourceStore {
  return {
    async move(userId, { linkId, fromMailboxId, toMailboxId }) {
      await client.$transaction(async (db) => {
        await lockBank(db, userId)
        const link = await readSourceForUpdate(db, userId, linkId, fromMailboxId)
        if (!link) throw new EmailConnectionNotFoundError()
        if (fromMailboxId === toMailboxId)
          throw new EmailSetupStateError("Elige otro correo de destino.")

        const [destination] = await db.$queryRaw<{ id: string }[]>`
          SELECT id FROM email_mailbox
          WHERE id = ${toMailboxId} AND "userId" = ${userId} AND status = 'active'
          FOR SHARE`
        if (!destination) throw new EmailConnectionNotFoundError()

        const { bankProvider } = link
        const target = { userId, bankProvider, mailboxId: toMailboxId }
        await claimMethod(db, target, "email")
        await db.emailBankLink.deleteMany({
          where: { ...target, status: "pending_setup", bankId: null },
        })
        await db.emailBankLink.update({
          where: { id: linkId, userId, mailboxId: fromMailboxId },
          data: {
            mailboxId: toMailboxId,
            sourceChangedAt: new Date(),
            replaySince:
              (link.suggestedMailboxId === toMailboxId ? link.suggestedSince : null) ??
              new Date(Date.now() - 30 * 86_400_000),
            suggestedMailboxId: null,
            suggestedSince: null,
          },
        })
        await releaseIfUnused(
          db,
          { userId, bankProvider, mailboxId: fromMailboxId },
          "email"
        )
      })
    },
    async suggest(userId, linkId, fromMailboxId, toMailboxId, since) {
      if (fromMailboxId === toMailboxId) return
      const destination = await client.emailMailbox.findFirst({
        where: { id: toMailboxId, userId, status: { in: ["active", "error"] } },
        select: { id: true },
      })
      if (!destination) return
      await client.$transaction(async (db) => {
        const link = await readSourceForUpdate(db, userId, linkId, fromMailboxId)
        if (!link) return
        const previous = link.suggestedMailboxId === toMailboxId ? link.suggestedSince : null
        const earliest = previous && previous < since ? previous : since
        const suggestedSince =
          link.sourceChangedAt && earliest < link.sourceChangedAt ? link.sourceChangedAt : earliest
        await db.emailBankLink.updateMany({
          where: activeSource(userId, linkId, fromMailboxId),
          data: { suggestedMailboxId: toMailboxId, suggestedSince },
        })
      })
    },
  }
}

export const emailSourceStore = makeEmailSourceStore()


function instruments(accounts: { externalId: string | null }[]) {
  return accounts
    .map(({ externalId }) => instrumentFromExternalId(externalId))
    .filter((instrument) => instrument !== null)
}

function refDigits(externalId: string): string {
  return externalId.replace(/\D/g, "")
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toStoredBucket(row: any): EmailStoredBucket {
  const currency = row.currency as CurrencyCode
  return {
    id: row.id,
    accountId: row.accountId,
    kind: row.kind as BucketKind,
    currency,
    limitAmount: Money.of(row.limitAmount.toString(), currency),
    used: Money.of(row.used.toString(), currency),
    available: Money.of(row.available.toString(), currency),
    reconciledAt: row.reconciledAt ?? null,
  }
}

type ConfirmedAccount = EmailConfirmPersistInput["accounts"][number]
type Notice = Pick<ResolvedEmailMovement, "date" | "direction" | "amount" | "description">

const noticeKey = (m: Notice): BankMovementKey => ({
  date: m.date.toISOString().slice(0, 10),
  direction: m.direction,
  amount: m.amount.toMajor(),
  currency: m.amount.currency,
  description: m.description,
})

async function nearbyStatementRows(
  db: Prisma.TransactionClient,
  userId: string,
  accountId: string,
  m: Notice,
  includeClaimed = false
) {
  const start = new Date(m.date)
  start.setUTCDate(start.getUTCDate() - STATEMENT_PAIR_DAYS)
  const end = new Date(m.date)
  end.setUTCDate(end.getUTCDate() + STATEMENT_PAIR_DAYS)
  const rows = await db.transaction.findMany({
    where: {
      userId,
      accountId,
      ...(includeClaimed
        ? { OR: [
          { externalId: null },
          { externalId: { startsWith: "email:" }, currency: m.amount.currency, amount: m.amount.toDecimalString() },
        ] }
        : { externalId: null }),
      reconciliation: { not: Prisma.DbNull },
      transactionDate: { gte: start, lte: end },
      direction: m.direction,
    },
  })
  return rows.map((c) => ({
    id: c.id,
    linked: !!c.externalId,
    date: c.transactionDate.toISOString().slice(0, 10),
    direction: m.direction,
    amount: Number(c.amount),
    currency: c.currency,
    description: c.description,
  }))
}

async function restoreAccount(
  db: Prisma.TransactionClient,
  accountId: string,
  bankId: string,
  asOf: Date,
  acc: ConfirmedAccount,
  now: Date
) {
  const account = await db.financialAccount.update({
    where: { id: accountId },
    data: { bankId, balance: acc.balance.toDecimalString(), lastSyncedAt: now },
    select: { userId: true, cards: { select: { id: true }, take: 1 } },
  })
  const kept: string[] = []
  for (const b of acc.buckets) {
    const key = { accountId, kind: b.kind, currency: b.currency }
    const data = {
      limitAmount: b.limitAmount.toDecimalString(),
      used: b.used.toDecimalString(),
      available: b.available.toDecimalString(),
      asOf,
      reconciledAt: null,
    }
    const existing = await db.balanceBucket.findFirst({ where: key, select: { id: true } })
    const bucket = existing
      ? await db.balanceBucket.update({ where: { id: existing.id }, data })
      : await db.balanceBucket.create({
          data: { ...key, ...data, userId: account.userId, cardId: account.cards[0]?.id ?? null },
        })
    kept.push(bucket.id)
  }
  await db.balanceBucket.deleteMany({ where: { accountId, id: { notIn: kept } } })
}

export function makeEmailSetupStore(tx?: Prisma.TransactionClient): EmailSetupStore {
  const client = tx ?? prisma
  const atomic = (run: (db: Prisma.TransactionClient) => Promise<void>) =>
    tx ? run(tx) : prisma.$transaction(run)
  return {
    readings: makeMailboxReadingStore(client),
    async transferAccounts(userId) {
      const { targets } = await readDirectory(client, userId)
      return (bank, number) => {
        const hash = numberHash(userId, number)
        const matches = targets.filter(t => t.bankKey === bank && t.numberHash === hash)
        return matches.length === 1 ? matches[0].accountId : null
      }
    },
    async confirmSetup(input: EmailConfirmPersistInput) {
      return prisma.$transaction(
        async (db) => {
          await lockBank(db, input.userId)
          const existing = await db.financialAccount.findMany({
            where: {
              userId: input.userId,
              bank: {
                userId: input.userId,
                provider: input.bankProvider,
                connectionMethod: "email",
                isActive: true,
              },
            },
            select: { externalId: true },
          })
          const hidden = await db.financialAccount.findMany({
            where: {
              userId: input.userId,
              bank: {
                userId: input.userId,
                provider: input.bankProvider,
                connectionMethod: "email",
                isActive: false,
              },
            },
            select: { id: true, externalId: true, reconciledUntil: true },
          })
          assertNewInstruments(instruments(input.accounts), instruments(existing))
          const now = new Date()
          const bank = await db.bank.create({
            data: {
              userId: input.userId,
              name: input.bankName,
              provider: input.bankProvider,
              connectionMethod: "email",
              lastSyncedAt: now,
            },
          })
          const accountIdByKey = new Map<string, string>()
          const bucketIdByKey = new Map<string, string>()
          let cards = 0
          const restored = new Map<string, Date | null>()
          for (const acc of input.accounts) {
            const previous = hiddenAccountFor(
              instrumentFromExternalId(acc.externalId),
              hidden
            )
            if (previous) {
              await restoreAccount(db, previous.id, bank.id, input.snapshotAt, acc, now)
              restored.set(previous.id, previous.reconciledUntil)
              accountIdByKey.set(acc.key, previous.id)
              if (acc.card) cards++
              for (const bucket of await db.balanceBucket.findMany({
                where: { accountId: previous.id },
                select: { id: true, kind: true },
              }))
                bucketIdByKey.set(`${acc.key}:${bucket.kind}`, bucket.id)
              continue
            }
            const account = await db.financialAccount.create({
              data: {
                userId: input.userId,
                bankId: bank.id,
                name: acc.name,
                accountType: acc.accountType,
                currency: acc.currency,
                balance: acc.balance.toDecimalString(),
                cardLast4: acc.cardLast4,
                provider: input.bankProvider,
                externalId: acc.externalId,
                lastSyncedAt: now,
              },
            })
            accountIdByKey.set(acc.key, account.id)
            let cardId: string | null = null
            if (acc.card) {
              const card = await db.card.create({
                data: {
                  userId: input.userId,
                  accountId: account.id,
                  cardType: acc.card.cardType,
                  cardLast4: acc.cardLast4,
                  brand: acc.card.brand,
                  provider: input.bankProvider,
                  externalId: acc.externalId,
                },
              })
              cardId = card.id
              cards++
            }
            for (const b of acc.buckets) {
              const bucket = await db.balanceBucket.create({
                data: {
                  userId: input.userId,
                  accountId: account.id,
                  cardId,
                  kind: b.kind,
                  currency: b.currency,
                  limitAmount: b.limitAmount.toDecimalString(),
                  used: b.used.toDecimalString(),
                  available: b.available.toDecimalString(),
                  asOf: input.snapshotAt,
                },
              })
              bucketIdByKey.set(`${acc.key}:${b.kind}`, bucket.id)
            }
          }
          if (restored.size)
            await db.bank.deleteMany({
              where: { userId: input.userId, isActive: false, accounts: { none: {} } },
            })
          await db.emailBankLink.update({
            where: {
              id: input.linkId,
              userId: input.userId,
              AND: { bankId: null },
            },
            data: {
              bankId: bank.id,
              status: "active",
              lastBalanceReconciledAt: input.snapshotAt,
            },
          })
          const directory = input.movements.some((m) => m.destination)
            ? await readDirectory(db, input.userId)
            : null
          let movements = 0
          let ambiguous = 0
          for (const m of input.movements) {
            const accountId = accountIdByKey.get(m.accountKey)
            if (!accountId) continue
            if (restored.has(accountId)) {
              const cutoff = [restored.get(accountId)]
              if (ownCreditEffect(m.date, m.bankReceivedAt ?? m.date, cutoff, input.snapshotAt) === "skip")
                continue
              const known = await db.transaction.findUnique({
                where: { accountId_externalId: { accountId, externalId: m.externalId } },
                select: { id: true },
              })
              if (known) continue
              const decision = decideEmailNotice(
                noticeKey(m),
                null,
                await nearbyStatementRows(db, input.userId, accountId, m)
              )
              if (decision.kind === "link") {
                const linked = await db.transaction.updateMany({
                  where: { id: decision.id, userId: input.userId, externalId: null },
                  data: { externalId: m.externalId, bankReceivedAt: m.bankReceivedAt },
                })
                if (linked.count !== 1) ambiguous++
              }
              if (decision.kind === "ambiguous") ambiguous++
              if (decision.kind !== "create") continue
            }
            const transfer = transferForEmail(
              input.userId,
              directory,
              accountId,
              m
            )
            await db.transaction.upsert({
              where: {
                accountId_externalId: { accountId, externalId: m.externalId },
              },
              create: {
                userId: input.userId,
                accountId,
                bucketId: m.bucketKind
                  ? (bucketIdByKey.get(`${m.accountKey}:${m.bucketKind}`) ??
                    null)
                  : null,
                externalId: m.externalId,
                transactionDate: m.date,
                description: m.description,
                amount: m.amount.toDecimalString(),
                currency: m.amount.currency,
                direction: m.direction,
                status: m.status,
                pending: false,
                isInternal: m.isInternal,
                ...emailKinds(m),
                ...transfer?.fields,
                bankReceivedAt: m.bankReceivedAt,
                ...(transfer?.kind === "own" && {
                  isInternal: true,
                  internalKind: "own_transfer",
                }),
              },
              update: {},
            })
            if (transfer?.accountId)
              await creditOwnTransfer(
                db,
                input.userId,
                transfer.accountId,
                input.bankProvider,
                m
              )
            movements++
          }
          return {
            bankId: bank.id,
            accounts: input.accounts.length,
            cards,
            movements,
            ambiguous,
          }
        },
        { timeout: 60_000 }
      )
    },

    async listActiveLinks(userId) {
      const rows = await client.emailBankLink.findMany({
        where: { userId, status: "active", bankId: { not: null } },
        orderBy: { createdAt: "asc" },
      })
      return rows.map(toLink)
    },

    async priorNotices(accountId, date, changedAt) {
      const day = date.toISOString().slice(0, 10)
      type Row = Pick<Transaction, keyof PriorNotice | "transactionDate" | "reconciliation">
      const rows = await client.$queryRaw<Row[]>`
        SELECT "externalId", "bankReceivedAt", description, amount, currency, direction,
               "transactionDate", reconciliation
        FROM "transaction"
        WHERE "accountId" = ${accountId} AND "createdAt" < ${changedAt}
          AND "externalId" LIKE 'email:%'
          AND ("transactionDate" = ${day}::date
            OR jsonb_path_query_first(reconciliation, '$.original.**.date') = to_jsonb(${day}::text))`
      const notices: PriorNotice[] = []
      for (const row of rows) {
        const add = ({ description, amount, currency, direction }: Row | BankMovementKey) =>
          notices.push({
            externalId: row.externalId, bankReceivedAt: row.bankReceivedAt,
            description, currency, direction,
            amount: Money.of(amount.toString(), currency as CurrencyCode).toDecimalString(),
          })
        if (row.transactionDate.toISOString().slice(0, 10) === day) add(row)
        const original = originalBankMovement(row.reconciliation)
        if (original?.date === day) add(original)
      }
      return notices
    },

    async clearReplay(linkId, mailboxId, since) {
      await client.emailBankLink.updateMany({
        where: { id: linkId, mailboxId, replaySince: since },
        data: { replaySince: null },
      })
    },

    async listInstruments(bankId, activeForUser) {
      const accountRows = await client.financialAccount.findMany({
        where: {
          bankId,
          ...(activeForUser && {
            userId: activeForUser,
            status: "active",
            bank: { userId: activeForUser, isActive: true },
          }),
        },
      })
      const accounts: EmailStoredAccount[] = accountRows.map((a) => ({
        id: a.id,
        accountType: a.accountType,
        currency: a.currency as CurrencyCode,
        externalRef: refDigits(a.externalId ?? ""),
        cardLast4: a.cardLast4 ?? null,
      }))
      const buckets = (
        await client.balanceBucket.findMany({
          where: { accountId: { in: accountRows.map((a) => a.id) } },
        })
      ).map(toStoredBucket)
      return { accounts, buckets }
    },

    async upsertMovements(userId, movements: ResolvedEmailMovement[], onlyMissing = false) {
      const directory = movements.some((m) => m.destination)
        ? await readDirectory(client, userId)
        : null
      const own = new Set<string>()
      const created = new Set<string>()
      const ambiguous = new Set<string>()
      const baseId = (id: string) => id.replace(/:(card|cash)$/, "")
      const idsToCheck = [
        ...new Set(
          movements
            .filter((m) => m.externalId.startsWith("email:"))
            .flatMap((m) => {
              const base = baseId(m.externalId)
              return [base, `${base}:card`, `${base}:cash`]
            })
        ),
      ]
      const existingIdentities = idsToCheck.length
        ? await client.transaction.findMany({
            where: { userId, externalId: { in: idsToCheck } },
            select: { externalId: true, accountId: true },
          })
        : []
      const identities = new Map<string, Set<string>>()
      for (const row of [...existingIdentities, ...movements]) {
        if (!row.externalId) continue
        const accounts = identities.get(row.externalId) ?? new Set<string>()
        accounts.add(row.accountId)
        identities.set(row.externalId, accounts)
      }
      const conflictingBases = new Set<string>()
      for (const m of movements) {
        const base = baseId(m.externalId)
        const accounts = identities.get(m.externalId)!
        if (
          accounts.size > 1 ||
          (m.externalId === base
            ? identities.has(`${base}:card`) || identities.has(`${base}:cash`)
            : identities.has(base))
        )
          conflictingBases.add(base)
      }
      const purchases = movements.filter(
        (m) =>
          m.balanceEffect !== "history" &&
          !m.isInternal &&
          m.direction === "debit" &&
          (m.bucketKind === "credit_national" || m.bucketKind === "credit_international")
      )
      const purchaseSet = new Set(purchases)
      const payments = purchases.length
        ? await client.transaction.findMany({
            where: {
              userId,
              direction: "credit",
              isInternal: true,
              accountId: { in: [...new Set(purchases.map((m) => m.accountId))] },
              transactionDate: {
                gte: new Date(
                  Math.min(...purchases.map((m) => +new Date(m.date.toISOString().slice(0, 10))))
                ),
              },
            },
            select: {
              accountId: true,
              bucketId: true,
              currency: true,
              transactionDate: true,
              bankReceivedAt: true,
            },
          })
        : []
      const latestPayment = new Map<string, { day: string; received: number }>()
      for (const payment of payments) {
        const key = JSON.stringify([payment.accountId, payment.currency, payment.bucketId])
        const day = payment.transactionDate.toISOString().slice(0, 10)
        const received = payment.bankReceivedAt?.getTime() ?? Infinity
        const latest = latestPayment.get(key)
        if (!latest || day > latest.day || (day === latest.day && received > latest.received))
          latestPayment.set(key, { day, received })
      }
      for (const m of movements) {
        if (conflictingBases.has(baseId(m.externalId))) {
          ambiguous.add(m.externalId)
          continue
        }
        const transfer = transferForEmail(userId, directory, m.accountId, m)
        const fields = {
          bankReceivedAt: m.bankReceivedAt,
          bucketId: m.bucketId,
          transactionDate: m.date,
          description: m.description,
          amount: m.amount.toDecimalString(),
          currency: m.amount.currency,
          direction: m.direction,
          status: "confirmed",
          pending: false,
          isInternal: m.isInternal,
        }
        await atomic(async (db) => {
          const previous = await db.transaction.findUnique({
            where: {
              accountId_externalId: {
                accountId: m.accountId,
                externalId: m.externalId,
              },
            },
          })
          if (onlyMissing && previous) return
          const decision = decideEmailNotice(
            noticeKey(m),
            previous && { reconciled: !!previous.reconciliation },
            previous ? [] : await nearbyStatementRows(db, userId, m.accountId, m, true)
          )
          if (decision.kind === "keep") return
          if (decision.kind === "link") {
            const linked = await db.transaction.updateMany({
              where: { id: decision.id, userId, accountId: m.accountId, externalId: null },
              data: {
                externalId: m.externalId,
                bankReceivedAt: m.bankReceivedAt,
              },
            })
            if (linked.count !== 1) ambiguous.add(m.externalId)
            return
          }
          if (decision.kind === "ambiguous") {
            ambiguous.add(m.externalId)
            return
          }
          if (decision.kind === "create" && purchaseSet.has(m)) {
            const day = m.date.toISOString().slice(0, 10)
            const later = [m.bucketId, null].some((bucketId) => {
              const payment = latestPayment.get(
                JSON.stringify([m.accountId, m.amount.currency, bucketId])
              )
              return (
                payment &&
                (payment.day > day ||
                  (payment.day === day &&
                    (!m.bankReceivedAt || payment.received >= m.bankReceivedAt.getTime())))
              )
            })
            if (later) {
              ambiguous.add(m.externalId)
              return
            }
          }
          const isOwn = decision.kind === "create" && transfer?.kind === "own"
          await db.transaction.upsert({
            where: {
              accountId_externalId: {
                accountId: m.accountId,
                externalId: m.externalId,
              },
            },
            create: {
              userId,
              accountId: m.accountId,
              externalId: m.externalId,
              ...fields,
              ...emailKinds(m),
              ...transfer?.fields,
              ...(isOwn && {
                isInternal: true,
                internalKind: "own_transfer",
              }),
            },
            update: {
              ...fields,
              isInternal: m.isInternal || (previous?.isInternal ?? false),
              ...(!previous?.destinationHash && transfer?.fields),
            },
          })
          if (decision.kind === "create") created.add(m.externalId)
          if (isOwn) {
            own.add(m.externalId)
            if (transfer.accountId) {
              const source = directory?.accounts.find((a) => a.id === m.accountId)
              if (!source) throw new Error("Falta el origen del traspaso")
              await creditOwnTransfer(db, userId, transfer.accountId, source.bankKey, m)
            }
          }
        })
      }
      const ids = movements.map((m) => m.externalId)
      return {
        ownExternalIds: [...own],
        createdExternalIds: ids.filter((id) => created.has(id)),
        ambiguousExternalIds: ids.filter((id) => ambiguous.has(id)),
      }
    },

    async updateBucketAmounts(bucketId, amounts) {
      await client.balanceBucket.update({
        where: { id: bucketId },
        data: {
          limitAmount: amounts.limitAmount.toDecimalString(),
          used: amounts.used.toDecimalString(),
          available: amounts.available.toDecimalString(),
          asOf: amounts.asOf,
          ...(amounts.reconciledAt
            ? { reconciledAt: amounts.reconciledAt }
            : {}),
        },
      })
    },

    async setAccountBalance(accountId, amount) {
      await client.financialAccount.update({
        where: { id: accountId },
        data: { balance: amount.toDecimalString() },
      })
    },

    async markBankSynced(bankId) {
      await client.bank.update({
        where: { id: bankId },
        data: { lastSyncedAt: new Date() },
      })
    },

    async disconnectLink(userId, linkId, mailboxId, pendingOnly) {
      await atomic(async (db) => {
        await lockBank(db, userId)
        const where = { id: linkId, userId, mailboxId, mailbox: { userId } }
        const link = await db.emailBankLink.findFirst({
          where,
          select: { bankId: true, bankProvider: true, status: true },
        })
        if (!link) throw new EmailConnectionNotFoundError()
        if (pendingOnly && (link.status !== "pending_setup" || link.bankId !== null))
          throw new EmailSetupStateError(
            "El banco ya no está pendiente. Actualiza la lista de correos antes de desconectarlo."
          )
        await db.emailBankLink.delete({ where })
        if (link.bankId)
          await db.bank.update({
            where: { id: link.bankId, userId },
            data: { isActive: false },
          })
        await releaseIfUnused(
          db,
          { userId, mailboxId, bankProvider: link.bankProvider },
          "email"
        )
      })
    },
  }
}
export const emailSetupStore = makeEmailSetupStore()

const g = globalThis as unknown as {
  lucaplanEmailScans?: ScanCache
  lucaplanLunaReads?: EmailConnectionDeps["lunaReads"]
}
const emailScans = (g.lucaplanEmailScans ??= new Map())
const lunaReads = (g.lucaplanLunaReads ??= new Map())

export const lunaAvailable = async () =>
  supportsLuna(integrationDeps.env.OPENAI_BASE_URL) && openaiConfigured(integrationDeps).catch(() => false)

export function makeEmailConnectionDeps(): EmailConnectionDeps {
  return {
    luna: openaiEmailReader,
    lunaReads,
    lunaAvailable,
    countReaders: (rows) => {
      for (const { mode, origin, review, cause, count } of rows)
        console.info(JSON.stringify({ level: "info", message: "mailbox_readers", mode, origin, review, cause, count }))
    },
    withBankLock: (userId, work) => prisma.$transaction(async db => {
      await lockBank(db,userId)
      return work(makeEmailSetupStore(db))
    },{timeout:120000}),
    mailboxes: emailMailboxRepository,
    links: emailBankLinkRepository,
    sources: emailSourceStore,
    methods: connectionMethodRepository,
    mail: makeEmailMailRouter(),
    isPaused: hasPendingDeletion,
    scans: emailScans,
    store: emailSetupStore,
    matchRecurring: matchRecurringForImported,
    runInstallments: runInstallmentsForImported,
    categorize: categorizePendingMovements,
    notify: notifyImportedForSync,
    followIncome: async (userId) => {
      await alignGlobalLimit(planDeps, userId, { allModes: true })
    },
    notifyConnectionError: async (userId, message) => { await sendPushToUser(pushDeps, userId, message) },
  }
}
