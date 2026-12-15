import { BankConnectionError } from "../../../domain/finance/finance.domain.ts"
import type {
  EmailMovementDef,
  ResolvedEmailMovement,
} from "../../../application/finance-use-cases/email-connection-use-cases.ts"
import { applyInternalCredit } from "../../../application/finance-use-cases/email-projection.ts"
import { Money } from "../../../domain/finance/money.ts"
import {
  classifyTransfer,
  ownCreditEffect,
  type Directory,
} from "../../../domain/finance/transfer-review.ts"
import type { Prisma } from "./generated/client.ts"
import { destinationFields, OWN_CREDIT_PREFIX } from "./transfer-identifiers.ts"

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

export type OwnCredit = Pick<
  Movement,
  "date" | "amount" | "bankReceivedAt" | "externalId"
> & {
  sourceBank: string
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
  return creditOwnTransfers(
    db,
    userId,
    accountId,
    [{ ...m, sourceBank }],
    "sync"
  )
}

export async function creditOwnTransfers(
  db: Prisma.TransactionClient,
  userId: string,
  accountId: string,
  movements: OwnCredit[],
  mode: "sync" | "review"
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
      buckets: {
        where: { userId, kind: { in: ["cash", "overdraft"] }, currency: "CLP" },
      },
    },
  })
  const cash = account.buckets.find((b) => b.kind === "cash")
  const line = account.buckets.find((b) => b.kind === "overdraft")
  const cutoffs = [account.reconciledUntil, cash?.reconciledAt]
  const snapshot =
    account.bank.emailBankLink?.lastBalanceReconciledAt ?? account.createdAt
  const credits = movements.flatMap((m) => {
    const received = m.bankReceivedAt ?? m.date
    const effect = ownCreditEffect(m.date, received, cutoffs, snapshot)
    if (effect === "skip") return []
    return [
      {
        ...m,
        received,
        effect,
        externalId: `${OWN_CREDIT_PREFIX}${m.sourceBank}:${m.externalId}`,
      },
    ]
  })
  if (!credits.length) return

  // La cartola puede incluir el abono antes de que llegue el comprobante del
  // origen. Una coincidencia de día e importe no autoriza una segunda alta.
  const posted = cutoffs.some(Boolean)
    ? await db.transaction.findMany({
        where: {
          userId,
          accountId,
          origin: "statement",
          isInternal: true,
          internalKind: "own_transfer",
          direction: "credit",
          status: "confirmed",
          currency: "CLP",
          transactionDate: { in: credits.map((c) => c.date) },
          amount: { in: credits.map((c) => c.amount.toDecimalString()) },
        },
        select: { transactionDate: true, amount: true },
      })
    : []
  const candidates = credits.filter(
    (c) =>
      !posted.some(
        (p) =>
          p.transactionDate.toISOString().slice(0, 10) ===
            c.date.toISOString().slice(0, 10) &&
          Money.of(p.amount.toString(), "CLP").compare(c.amount) === 0
      )
  )
  if (mode === "review" && candidates.length !== credits.length)
    throw new BankConnectionError(
      "Hay un traspaso del mismo importe y día en la cartola de destino. Concilia con un corte posterior antes de reclasificar."
    )
  if (!candidates.length) return
  const created = await db.transaction.createManyAndReturn({
    skipDuplicates: true,
    select: { externalId: true },
    data: candidates.map((m) => ({
      userId,
      accountId,
      externalId: m.externalId,
      bucketId: cash?.id,
      origin: "email",
      description: "Traspaso entre cuentas propias",
      transactionDate: m.date,
      bankReceivedAt: m.received,
      amount: m.amount.toDecimalString(),
      currency: "CLP",
      direction: "credit",
      isInternal: true,
      internalKind: "own_transfer",
      reviewed: true,
    })),
  })
  const ids = new Set(created.map((row) => row.externalId))
  const projectedCredits = candidates.filter(
    (c) => c.effect === "project" && ids.delete(c.externalId)
  )
  if (!projectedCredits.length) return
  // Una caja de $0 puede esconder deuda previa o un cargo que usó la línea.
  // Sin el saldo anterior no se puede distinguir. Al lanzar se revierte todo el lote.
  if (mode === "review" && line && Number(line.used) > 0) {
    const first = projectedCredits.reduce((a, b) =>
      a.date.getTime() === b.date.getTime()
        ? a.received <= b.received
          ? a
          : b
        : a.date < b.date
          ? a
          : b
    )
    const later = await db.transaction.findFirst({
      where: {
        userId,
        accountId,
        status: "confirmed",
        direction: "debit",
        currency: "CLP",
        bucketId: cash?.id,
        OR: [
          { transactionDate: { gt: first.date } },
          {
            transactionDate: first.date,
            OR: [
              { bankReceivedAt: null },
              { bankReceivedAt: { gte: first.received } },
            ],
          },
        ],
      },
      select: { id: true },
    })
    if (later)
      throw new BankConnectionError(
        "Concilia la cuenta de destino antes de reclasificar. Hay cargos posteriores que pudieron usar la línea de crédito."
      )
  }
  const total = projectedCredits.reduce(
    (sum, c) => sum.add(c.amount),
    Money.zero("CLP")
  )
  if (!cash) {
    await db.financialAccount.update({
      where: { id: accountId, userId },
      data: { balance: { increment: total.toDecimalString() } },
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
    total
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
