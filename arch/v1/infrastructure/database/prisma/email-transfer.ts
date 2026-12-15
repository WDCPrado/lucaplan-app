import { todayKey } from "../../../../shared/today.ts"
import type {
  EmailMovementDef,
  ResolvedEmailMovement,
} from "../../../application/finance-use-cases/email-connection-use-cases.ts"
import { applyInternalCredit } from "../../../application/finance-use-cases/email-projection.ts"
import { Money } from "../../../domain/finance/money.ts"
import {
  classifyTransfer,
  type Directory,
} from "../../../domain/finance/transfer-review.ts"
import type { Prisma } from "./generated/client.ts"
import { destinationFields } from "./transfer-identifiers.ts"

type Movement = EmailMovementDef | ResolvedEmailMovement

export function transferForEmail(
  userId: string,
  directory: Directory | null,
  accountId: string,
  m: Movement
) {
  if (
    !m.destination ||
    !directory ||
    m.direction !== "debit" ||
    m.amount.currency !== "CLP" ||
    m.isInternal
  )
    return null
  const fields = destinationFields(userId, m.destination)
  const match = classifyTransfer(directory, accountId, {
    bankKey: fields.destinationBank,
    numberHash: fields.destinationHash,
    last4: fields.destinationLast4,
    rutHash: fields.destinationRutHash,
  })
  return { fields, ...match }
}

// Se llama en la misma transacción que el alta o la revisión del débito. Un aviso
// entrante nunca crea otra fila. Al reconectar cambia el ID local del débito,
// pero la identidad del aviso y el banco emisor se mantienen.
export async function creditOwnTransfer(
  db: Prisma.TransactionClient,
  userId: string,
  accountId: string,
  sourceBank: string,
  m: Pick<Movement, "date" | "amount" | "bankReceivedAt" | "externalId">
) {
  const account = await db.financialAccount.findFirstOrThrow({
    where: {
      id: accountId,
      userId,
      accountType: "checking",
      currency: "CLP",
      status: "active",
    },
    select: {
      reconciledUntil: true,
      createdAt: true,
      bank: {
        select: {
          emailBankLink: { select: { lastBalanceReconciledAt: true } },
        },
      },
      buckets: { where: { userId, kind: "cash", currency: "CLP" } },
    },
  })
  const cash = account.buckets[0]
  const received = m.bankReceivedAt ?? m.date
  const day = m.date.toISOString().slice(0, 10)
  for (const cutoff of [account.reconciledUntil, cash?.reconciledAt]) {
    if (cutoff && (received <= cutoff || day < todayKey(cutoff))) return
  }
  const snapshot =
    account.bank.emailBankLink?.lastBalanceReconciledAt ?? account.createdAt
  const result = await db.transaction.createMany({
    skipDuplicates: true,
    data: {
      userId,
      accountId,
      externalId: `email:own:${sourceBank}:${m.externalId}`,
      bucketId: cash?.id,
      origin: "email",
      description: "Traspaso entre cuentas propias",
      transactionDate: m.date,
      bankReceivedAt: received,
      amount: m.amount.toDecimalString(),
      currency: "CLP",
      direction: "credit",
      isInternal: true,
      internalKind: "own_transfer",
      reviewed: true,
    },
  })
  if (!result.count || received <= snapshot || day < todayKey(snapshot)) return
  if (!cash) {
    await db.financialAccount.update({
      where: { id: accountId, userId },
      data: { balance: { increment: m.amount.toDecimalString() } },
    })
    return
  }
  const { cash: projected } = applyInternalCredit(
    {
      limitAmount: Money.of(cash.limitAmount.toString(), "CLP"),
      available: Money.of(cash.available.toString(), "CLP"),
      used: Money.of(cash.used.toString(), "CLP"),
    },
    null,
    m.amount
  )
  const balance = projected.available.toDecimalString()
  await db.balanceBucket.update({
    where: { id: cash.id, userId },
    data: { available: balance, asOf: new Date() },
  })
  await db.financialAccount.update({
    where: { id: accountId, userId },
    data: { balance },
  })
}
