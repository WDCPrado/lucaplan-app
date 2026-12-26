import { creditOwnTransfers, type OwnCredit } from "./email-transfer.ts"
import { Money } from "../../../domain/finance/money.ts"
import { numberHash, rutHash } from "./transfer-identifiers.ts"
import { scanTransferHistory } from "./scan-transfer-history.infrastructure.ts"
import { LockBusyError } from "../../../../shared/mutex.ts"
import type {
  TransferDeps,
  TransferStore,
} from "../../../application/finance-use-cases/own-transfers.ts"
import { normalizeAccount } from "../../../domain/finance/own-transfer.ts"
import { BankConnectionError } from "../../../domain/finance/finance.domain.ts"
import {
  transferDirectory,
  type TransferRow,
} from "../../../domain/finance/transfer-review.ts"
import { prisma } from "./client.ts"
import { Prisma } from "./generated/client.ts"

type DB = Prisma.TransactionClient
const RUT_KEY = "own_transfer_rut_hash"
export async function lockBank(db: DB, userId: string) {
  const [lock] = await db.$queryRaw<
    { locked: boolean }[]
  >`SELECT pg_try_advisory_xact_lock(hashtext(${userId})) AS locked`
  if (!lock.locked)
    throw new LockBusyError("Hay una sincronización o conciliación en curso")
}

export async function readDirectory(db: DB, userId: string) {
  const [rut, targets, accounts] = await Promise.all([
    db.userSetting.findUnique({
      where: { userId_key: { userId, key: RUT_KEY } },
    }),
    db.ownTransferTarget.findMany({ where: { userId } }),
    db.financialAccount.findMany({
      where: {
        userId,
        accountType: "checking",
        currency: "CLP",
        status: "active",
        bank: { userId },
      },
      select: {
        id: true,
        name: true,
        externalId: true,
        cardLast4: true,
        bank: { select: { name: true, provider: true, isActive: true } },
      },
    }),
  ])
  const own = accounts.map((a) => {
    const bankKey = a.bank.provider
    const prefix = "email:" + bankKey + ":acct:"
    const number =
      bankKey !== "machbank" && a.externalId?.startsWith(prefix)
        ? normalizeAccount(a.externalId.slice(prefix.length))
        : null
    return {
      id: a.id,
      name: a.bank.name + " · " + a.name,
      bankKey,
      last4: number?.slice(-4) ?? a.cardLast4,
      numberHash: number ? numberHash(userId, number) : null,
      active: a.bank.isActive,
    }
  })
  const connected = own.filter((a) => a.active)
  // Desconectada sigue siendo propia: el traspaso no es un gasto, pero tampoco mueve su saldo oculto.
  const hidden = own.filter((a) => !a.active)
  const recognized = hidden.flatMap(({ bankKey, numberHash, last4 }) =>
    numberHash && last4 && !targets.some((t) => t.bankKey === bankKey && t.numberHash === numberHash)
      ? [{ userId, bankKey, numberHash, last4, accountId: null }]
      : []
  )
  return transferDirectory(
    connected,
    targets
      .map((t) =>
        hidden.some((a) => a.id === t.accountId) ? { ...t, accountId: null } : t
      )
      .filter(
        (t) =>
          !t.accountId ||
          connected.some((a) => a.id === t.accountId && a.bankKey === t.bankKey)
      )
      .concat(recognized),
    rut?.value ?? null
  )
}

const reviewable = {
  origin: "email",
  direction: "debit",
  currency: "CLP",
  status: "confirmed",
  pending: false,
  isInternal: false,
  destinationHash: { not: null },
  externalId: { not: null },
  reconciliation: { equals: Prisma.DbNull },
  transferSkipped: false,
  recurringTemplateId: null,
  installmentItemId: null,
  installmentPlanAsSource: null,
  reimbursementsPaid: { none: {} },
  reversals: { none: {} },
} satisfies Prisma.TransactionWhereInput

function transferStore(db: DB, userId: string): TransferStore {
  return {
    async read() {
      const directory = await readDirectory(db, userId)
      const destinations: Prisma.TransactionWhereInput[] =
        directory.targets.map((target) => ({
          destinationBank: target.bankKey,
          destinationHash: target.numberHash,
        }))
      if (directory.ownerRutHash)
        destinations.push({ destinationRutHash: directory.ownerRutHash })
      if (!destinations.length) return { directory, rows: [] }
      const movements = await db.transaction.findMany({
        where: { ...reviewable, userId, account: { userId }, OR: destinations },
        select: {
          id: true,
          accountId: true,
          transactionDate: true,
          amount: true,
          bucket: { select: { reconciledAt: true } },
          account: {
            select: {
              name: true,
              reconciledUntil: true,
              bank: { select: { name: true } },
            },
          },
          destinationBank: true,
          destinationHash: true,
          destinationLast4: true,
          destinationRutHash: true,
        },
        orderBy: [{ transactionDate: "desc" }, { id: "asc" }],
      })
      const rows: TransferRow[] = []
      for (const m of movements) {
        if (!m.destinationBank || !m.destinationHash || !m.destinationLast4)
          continue
        rows.push({
          id: m.id,
          source: m.account.bank.name + " · " + m.account.name,
          accountId: m.accountId,
          date: m.transactionDate,
          amount: Number(m.amount),
          reconciledUntil: m.account.reconciledUntil,
          bucketCutoff: m.bucket?.reconciledAt,
          skipped: false,
          committed: false,
          destination: {
            bankKey: m.destinationBank,
            numberHash: m.destinationHash,
            last4: m.destinationLast4,
            rutHash: m.destinationRutHash,
          },
        })
      }
      return { directory, rows }
    },
    numberHash: (number) => numberHash(userId, number),
    rutHash: (rut) => rutHash(userId, rut),
    async saveRut(value) {
      await db.userSetting.upsert({
        where: { userId_key: { userId, key: RUT_KEY } },
        create: { userId, key: RUT_KEY, value },
        update: { value },
      })
    },
    async register(target) {
      const { bankKey, numberHash, accountId } = target
      await db.ownTransferTarget.upsert({
        where: { userId_bankKey_numberHash: { userId, bankKey, numberHash } },
        create: { userId, ...target },
        update: { accountId },
      })
    },
    async review(selected, apply) {
      const ids = selected.map((row) => row.id)
      const credits = new Map(
        selected.map((row) => [row.id, row.destinationId])
      )
      if (apply && selected.some((row) => row.destinationId)) {
        const debits = await db.transaction.findMany({
          where: { ...reviewable, userId, id: { in: ids } },
          select: {
            id: true,
            amount: true,
            externalId: true,
            bankReceivedAt: true,
            transactionDate: true,
            account: { select: { bank: { select: { provider: true } } } },
          },
        })
        const batches = new Map<string, OwnCredit[]>()
        for (const debit of debits) {
          const destinationId = credits.get(debit.id)
          if (!destinationId || !debit.externalId) continue
          const batch = batches.get(destinationId) ?? []
          batch.push({
            sourceBank: debit.account.bank.provider,
            externalId: debit.externalId,
            amount: Money.of(debit.amount.toString(), "CLP"),
            date: debit.transactionDate,
            bankReceivedAt: debit.bankReceivedAt ?? undefined,
          })
          batches.set(destinationId, batch)
        }
        for (const [destinationId, batch] of batches) {
          await creditOwnTransfers(db, userId, destinationId, batch, "review")
        }
      }
      const { count } = await db.transaction.updateMany({
        where: { ...reviewable, userId, id: { in: ids } },
        data: apply
          ? {
              isInternal: true,
              internalKind: "own_transfer",
              categoryId: null,
              reviewed: true,
            }
          : { transferSkipped: true },
      })
      if (count !== ids.length)
        throw new BankConnectionError(
          "Los movimientos cambiaron. Vuelve a revisar los traspasos."
        )
    },
  }
}

export const ownTransferDeps: TransferDeps = {
  async scan(userId) {
    try {
      await scanTransferHistory(userId)
    } catch {
      throw new BankConnectionError(
        "No se pudo completar la búsqueda. Revisa la conexión de Outlook e inténtalo de nuevo."
      )
    }
  },
  run(userId, write, work) {
    if (!write) return work(transferStore(prisma, userId))
    return prisma.$transaction(
      async (db) => {
        await lockBank(db, userId)
        return work(transferStore(db, userId))
      },
      { isolationLevel: "Serializable", timeout: 60000 }
    )
  },
}
