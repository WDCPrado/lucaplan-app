import { hasPendingDeletion } from "./data-deletion-pending.ts"
import {
  scanTransferHistory as scanHistory,
  TransferHistoryError,
  type TransferHistoryDeps,
  type TransferHistoryMovement,
  type TransferHistoryScope,
} from "../../../application/finance-use-cases/scan-transfer-history.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import { Prisma } from "./generated/client.ts"
import { destinationFields } from "./transfer-identifiers.ts"
import { prisma } from "./client.ts"
import { makeEmailMailRouter } from "../../http/email/provider-registry.ts"

const PAGE_SIZE = 200

function sourceAccount(
  userId: string,
  scope: TransferHistoryScope
): Prisma.FinancialAccountWhereInput {
  return {
    userId,
    status: "active",
    bankId: scope.bankId,
    bank: {
      id: scope.bankId,
      userId,
      isActive: true,
      provider: scope.bankProvider,
      emailBankLink: {
        id: scope.linkId,
        userId,
        bankProvider: scope.bankProvider,
        status: "active",
        mailbox: { id: scope.mailboxId, userId, status: "active" },
      },
    },
  }
}

export function makeTransferHistoryStore(
  db: Pick<Prisma.TransactionClient, "emailBankLink" | "transaction">,
  fields = destinationFields
): TransferHistoryDeps["store"] {
  return {
    async listScopes(userId) {
      const links = await db.emailBankLink.findMany({
        where: {
          userId,
          status: "active",
          mailbox: { userId, status: "active" },
          bank: { userId, isActive: true },
        },
        select: {
          id: true,
          userId: true,
          bankId: true,
          bankProvider: true,
          mailboxId: true,
          status: true,
          lastBalanceReconciledAt: true,
          mailbox: { select: { userId: true, status: true } },
          bank: {
            select: {
              provider: true,
              accounts: {
                where: { userId, status: "active" },
                select: {
                  id: true,
                  accountType: true,
                  currency: true,
                  externalId: true,
                  cardLast4: true,
                  reconciledUntil: true,
                },
              },
            },
          },
        },
      })
      return links.flatMap((link) => {
        if (
          !link.bankId ||
          !link.bank ||
          link.bank.provider !== link.bankProvider
        )
          return []
        return [
          {
            userId,
            bankId: link.bankId,
            bankProvider: link.bankProvider,
            mailboxId: link.mailboxId,
            linkId: link.id,
            mailboxUserId: link.mailbox.userId,
            mailboxStatus: link.mailbox.status,
            linkStatus: link.status,
            lastBalanceReconciledAt: link.lastBalanceReconciledAt,
            accounts: link.bank.accounts.map((a) => ({
              ...a,
              currency: a.currency as CurrencyCode,
              // Misma referencia persistida por setup/sync: último segmento, sin máscara.
              externalRef: (a.externalId?.split(":").pop() ?? "").replace(
                /\D/g,
                ""
              ),
            })),
          },
        ]
      })
    },
    async listMovements(userId, scope) {
      const result: TransferHistoryMovement[] = []
      const accountIds = scope.accounts
        .filter((a) => a.accountType === "checking" && a.currency === "CLP")
        .map((a) => a.id)
      if (!accountIds.length) return result
      let cursor: string | undefined
      for (;;) {
        const rows = await db.transaction.findMany({
          // Prefiltro de eligible; el caso de uso conserva sus defensas y los cortes.
          where: {
            userId,
            accountId: { in: accountIds },
            account: {
              ...sourceAccount(userId, scope),
              accountType: "checking",
              currency: "CLP",
            },
            origin: "email",
            direction: "debit",
            currency: "CLP",
            amount: { gt: 0 },
            externalId: { not: null },
            NOT: { externalId: "" },
            status: "confirmed",
            isInternal: false,
            reconciliation: { equals: Prisma.DbNull },
            destinationBank: null,
            destinationHash: null,
            destinationLast4: null,
            destinationRutHash: null,
          },
          select: {
            id: true,
            accountId: true,
            externalId: true,
            origin: true,
            direction: true,
            currency: true,
            amount: true,
            transactionDate: true,
            bankReceivedAt: true,
            reconciliation: true,
            status: true,
            isInternal: true,
            destinationBank: true,
            destinationHash: true,
            destinationLast4: true,
            destinationRutHash: true,
            bucketId: true,
            bucket: {
              select: { userId: true, accountId: true, reconciledAt: true },
            },
          },
          orderBy: { id: "asc" },
          take: PAGE_SIZE,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        })
        for (const row of rows) {
          if (
            row.currency !== "CLP" ||
            (row.bucket &&
              (row.bucket.userId !== userId ||
                row.bucket.accountId !== row.accountId))
          )
            continue
          result.push({
            ...row,
            amount: Money.of(row.amount.toString(), "CLP"),
            date: row.transactionDate,
            bucketReconciledAt: row.bucket?.reconciledAt ?? null,
          })
        }
        if (rows.length < PAGE_SIZE) break
        cursor = rows[rows.length - 1].id
      }
      return result
    },
    async saveDestination(userId, scope, movement, destination) {
      const account = scope.accounts.find((a) => a.id === movement.accountId)
      if (!account) return
      const privateFields = fields(userId, destination)
      await db.transaction.updateMany({
        where: {
          id: movement.id,
          userId,
          accountId: movement.accountId,
          externalId: movement.externalId,
          origin: "email",
          direction: "debit",
          currency: "CLP",
          status: "confirmed",
          isInternal: false,
          amount: movement.amount.toDecimalString(),
          transactionDate: movement.date,
          bankReceivedAt: movement.bankReceivedAt,
          reconciliation: { equals: Prisma.DbNull },
          destinationBank: null,
          destinationHash: null,
          destinationLast4: null,
          destinationRutHash: null,
          account: {
            ...sourceAccount(userId, scope),
            accountType: "checking",
            currency: "CLP",
            reconciledUntil: account.reconciledUntil,
            ...(account.externalId !== undefined
              ? { externalId: account.externalId }
              : {}),
          },
          bucketId: movement.bucketId,
          ...(movement.bucketId
            ? {
                bucket: {
                  userId,
                  accountId: movement.accountId,
                  reconciledAt: movement.bucketReconciledAt,
                },
              }
            : {}),
        },
        // Selección explícita: aun un helper ampliado no puede escribir texto ni alterar el cargo.
        data: {
          destinationBank: privateFields.destinationBank,
          destinationHash: privateFields.destinationHash,
          destinationLast4: privateFields.destinationLast4,
          destinationRutHash: privateFields.destinationRutHash,
        },
      })
    },
  }
}

export async function scanTransferHistory(userId: string): Promise<void> {
  if (await hasPendingDeletion(userId)) return
  try {
    await scanHistory(
      { mail: makeEmailMailRouter(), store: makeTransferHistoryStore(prisma) },
      userId
    )
  } catch {
    throw new TransferHistoryError()
  }
}
