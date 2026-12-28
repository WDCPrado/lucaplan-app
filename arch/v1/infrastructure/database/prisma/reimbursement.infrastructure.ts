import { createHash } from "node:crypto"
import { STATEMENT_PAIR_DAYS } from "../../../domain/finance/bank-reconciliation.domain.ts"
import { todayKey } from "../../../../shared/today.ts"
import { prisma } from "./client.ts"
import type { Prisma } from "./generated/client.ts"
import { exchangeRateProvider } from "../../http/exchange/usd-clp.ts"
import type { ExchangeRateProvider } from "../../../domain/finance/exchange.domain.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import {
  compareReimbursement,
  creditUsed,
  REIMBURSABLE_CREDIT_KINDS,
  reimbursedExpense,
  sumMoney,
  type ReimbursementConversion,
} from "../../../domain/finance/reimbursement.domain.ts"
import { PluginReferenceError, PluginRejection } from "../../../application/plugin-use-cases/plugin-tools.ts"
import { currentBudgetPeriod } from "../../../application/finance-use-cases/budget-period-use-cases.ts"
import { budgetPeriodSettings } from "./budget-period.infrastructure.ts"
import {
  CANDIDATES_DAYS_AFTER,
  CANDIDATES_DAYS_BEFORE,
  rankReimbursementCandidates,
} from "../../../application/finance-use-cases/reimbursement-candidates.ts"

/** Serializable retries re-read both capacities and the unique pair after a racing commit. */
export async function reimbursementTransaction<T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(work, { isolationLevel: "Serializable" })
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string }
      // Un conflicto de serialización dentro de un $queryRaw llega como P2010 con SQLSTATE 40001.
      const conflict = code === "P2034" || code === "P2002" || (code === "P2010" && /40001/.test(message ?? ""))
      if (attempt >= 4 || !conflict) throw error
    }
  }
}

type LinkInput = {
  expenseId: string
  creditId: string
  amount: number
  currency?: CurrencyCode
  conversion?: ReimbursementConversion
}

function exactMoney(amount: number, currency: CurrencyCode): Money {
  if (!(amount > 0) || amount > 1e12 || Money.of(amount, currency).toMajor() !== amount)
    throw new PluginRejection(currency === "CLP"
      ? "El reembolso debe ser un importe positivo entero en CLP"
      : "El reembolso debe ser un importe positivo en USD con hasta 2 decimales")
  return Money.of(amount, currency)
}

async function rateOfExpense(rates: ExchangeRateProvider, expenseDate: Date) {
  return { clpPerUsd: await rates.clpPerUsdAt(expenseDate), date: expenseDate.toISOString().slice(0, 10) }
}

async function reimbursementConversion(
  userId: string, expenseId: string, creditCurrency: string,
  explicit: ReimbursementConversion | undefined, rates: ExchangeRateProvider
): Promise<ReimbursementConversion | undefined> {
  if (explicit) {
    if (!(explicit.clpPerUsd > 0) || !Number.isFinite(explicit.clpPerUsd) || explicit.date > todayKey())
      throw new PluginRejection("La conversión necesita una tasa positiva y una fecha que no sea futura")
    return { ...explicit, clpPerUsd: Number(explicit.clpPerUsd.toFixed(6)) }
  }
  const expense = await prisma.transaction.findFirst({
    where: { id: expenseId, userId }, select: { currency: true, transactionDate: true },
  })
  if (!expense || expense.currency === creditCurrency) return undefined
  const { clpPerUsd, date } = await rateOfExpense(rates, expense.transactionDate)
  return clpPerUsd === null ? undefined : { clpPerUsd, date }
}

export async function linkReimbursement(userId: string, input: LinkInput, rates = exchangeRateProvider) {
  const currency = input.currency ?? "CLP"
  exactMoney(input.amount, currency)
  const conversion = await reimbursementConversion(userId, input.expenseId, currency, input.conversion, rates)
  return reimbursementTransaction(db => linkInTransaction(db, userId, { ...input, currency, conversion }, !!input.conversion))
}

function linkDetails(covered: Money, credit: Money, pending: Money, conversion?: ReimbursementConversion) {
  return {
    creditCurrency: credit.currency,
    expenseCurrency: covered.currency,
    coveredExpense: covered.toMajor(),
    pendingExpense: pending.toMajor(),
    coverage: pending.isZero ? "total" as const : "partial" as const,
    conversion: conversion ? { ...conversion, ...compareReimbursement(covered, credit, conversion.clpPerUsd) } : null,
  }
}

async function linkInTransaction(
  db: Prisma.TransactionClient, userId: string,
  input: LinkInput & { currency: CurrencyCode }, explicitConversion = false
) {
  const requested = exactMoney(input.amount, input.currency)
  // Serialize against ordinary transaction edits/deletes too (those may use ReadCommitted).
  // Stable order avoids deadlocks when two links share a credit or an expense.
  await db.$queryRaw`SELECT id FROM "transaction"
    WHERE "userId" = ${userId} AND id IN (${input.expenseId}, ${input.creditId})
    ORDER BY id FOR UPDATE`
  const [expense, credit] = await Promise.all([
    db.transaction.findFirst({ where: { id: input.expenseId, userId } }),
    db.transaction.findFirst({ where: { id: input.creditId, userId } }),
  ])
  if (!expense || !credit) throw new PluginReferenceError(!expense ? "expenseId" : "creditId")
  if (expense.direction !== "debit" || credit.direction !== "credit" ||
      expense.status !== "confirmed" || credit.status !== "confirmed" ||
      expense.isInternal || credit.isInternal)
    throw new PluginRejection("Se requiere gasto y abono confirmados no internos")
  if (credit.currency !== input.currency)
    throw new PluginRejection(`El abono está en ${credit.currency}: indica el importe en esa moneda`)
  const expenseCurrency = expense.currency as CurrencyCode
  const cross = expenseCurrency !== input.currency
  if (explicitConversion && !cross)
    throw new PluginRejection("Gasto y abono tienen la misma moneda: no indiques una conversión")
  const [expenseLinks, creditLinks] = await Promise.all([
    db.expenseReimbursement.findMany({ where: { expenseId: expense.id }, include: { budgetEffects: true } }),
    db.expenseReimbursement.findMany({ where: { creditId: credit.id } }),
  ])
  const expenseFree = Money.of(expense.amount.toString(), expenseCurrency)
    .subtract(sumMoney(expenseLinks.map(link => Number(link.amount)), expenseCurrency))
  const creditFree = Money.of(credit.amount.toString(), input.currency)
    .subtract(sumMoney(creditLinks.map(creditUsed), input.currency))
  const current = expenseLinks.find(link => link.creditId === credit.id)
  if (current) {
    if (creditUsed(current) !== input.amount) throw new PluginRejection("Vínculo existente con otro importe")
    const conversion = current.clpPerUsd && current.rateDate
      ? { clpPerUsd: Number(current.clpPerUsd), date: current.rateDate.toISOString().slice(0, 10) } : undefined
    if (explicitConversion && (conversion?.clpPerUsd !== input.conversion?.clpPerUsd || conversion?.date !== input.conversion?.date))
      throw new PluginRejection("Vínculo existente con otra tasa o fecha; deshazlo antes de cambiarla")
    return { reimbursementId: current.id, amount: input.amount, created: false, netExpenseReduction: 0,
      ...linkDetails(Money.of(current.amount.toString(), expenseCurrency), requested, expenseFree, conversion),
      budgetAdjustment: { applied: false, alreadyApplied: false,
        effects: current.budgetEffects, legacy: current.budgetEffects.length === 0 } }
  }
  if (expense.categoryId) await db.$queryRaw`SELECT id FROM category
    WHERE id = ${expense.categoryId} AND "userId" = ${userId} FOR UPDATE`
  const category = expense.categoryId
    ? await db.category.findFirst({ where: { id: expense.categoryId, userId, type: "expense", isActive: true } })
    : null
  if (!category) throw new PluginRejection("Asigna primero una categoría de gasto activa a la compra; no se creó el reembolso")
  const conversion = cross ? input.conversion : undefined
  if (cross && !conversion)
    throw new PluginRejection("No hay dólar observado para la fecha del gasto. Reintenta más tarde o indica la tasa y su fecha")
  const covered = requested.compare(creditFree) > 0 || !expenseFree.isPositive
    ? null : reimbursedExpense(expenseFree, requested, conversion?.clpPerUsd ?? 1)
  if (!covered)
    throw new PluginRejection(cross
      ? "La compensación excede el saldo libre del abono o supera en más de 10 % el equivalente de lo que falta devolver. Indica solo la parte que corresponde a este gasto"
      : "La compensación excede el saldo libre del gasto o abono")
  if (!covered.isPositive) throw new PluginRejection("El importe es menor que un centavo del gasto")
  const settings = await budgetPeriodSettings(db, userId)
  const { year, month } = await currentBudgetPeriod({ periodSettings: settings }, userId, expense.transactionDate.toISOString().slice(0, 10))
  const effect = { mode: settings.mode, year, month, categoryId: category.id, treatment: "automatic" }
  const linked = await db.expenseReimbursement.create({ data: {
    userId, expenseId: expense.id, creditId: credit.id, amount: covered.toDecimalString(),
    ...(conversion ? {
      creditAmount: requested.toDecimalString(), clpPerUsd: conversion.clpPerUsd, rateDate: new Date(conversion.date),
    } : {}),
    budgetEffects: { create: effect },
  } })
  // Un abono cubierto entero por reembolsos deja de ser ingreso del plan (WDC-183); uno parcial sigue
  // siendo ingreso. Un reverso se queda reverso.
  if (credit.creditKind === "income" && requested.compare(creditFree) === 0)
    await db.transaction.update({ where: { id: credit.id, userId }, data: { creditKind: "reimbursement" } })
  return { reimbursementId: linked.id, amount: input.amount, created: true,
    ...linkDetails(covered, requested, expenseFree.subtract(covered), conversion),
    budgetAdjustment: { applied: false, alreadyApplied: false, amount: 0,
      ...effect, categoryName: category.name, legacy: false }, netExpenseReduction: covered.toMajor() }
}

/** El presupuesto usa un abono respaldado sin establecer un saldo bancario ni simular caja. */
export async function registerReimbursement(userId: string, input: {
  expenseId: string; accountId: string; date: string; amount: number; currency?: CurrencyCode
  description: string; evidence: string; reference?: string; conversion?: ReimbursementConversion
}, rates = exchangeRateProvider) {
  const currency = input.currency ?? "CLP"
  exactMoney(input.amount, currency)
  const day = new Date(input.date + "T00:00:00Z")
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== input.date || input.date > todayKey())
    throw new PluginRejection("Indica la fecha real del abono recibido, no una fecha futura")
  const ref = input.reference?.trim().toLowerCase() ||
    JSON.stringify([input.date, input.amount, input.description.trim().toLowerCase()])
  const externalId = "refund-receipt:" + createHash("sha256").update(ref).digest("hex")
  const conversion = await reimbursementConversion(userId, input.expenseId, currency, input.conversion, rates)
  return reimbursementTransaction(async db => {
    const account = await db.financialAccount.findFirst({
      where: { id: input.accountId, userId, status: "active", currency,
        accountType: { in: ["checking", "savings", "wallet"] } },
      select: { id: true },
    })
    if (!account) throw new PluginReferenceError("accountId")
    const existing = await db.transaction.findFirst({
      where: { userId, accountId: account.id, externalId },
      include: { reimbursementsReceived: { select: { expenseId: true, amount: true, creditAmount: true } } },
    })
    const link = existing?.reimbursementsReceived.find(r => r.expenseId === input.expenseId)
    if (existing && (!link || creditUsed(link) !== input.amount))
      throw new PluginRejection("La referencia ya existe. Revisa el abono y no crees otro")
    if (!existing) {
      const windowMs = STATEMENT_PAIR_DAYS * 86_400_000
      const nearby = await db.transaction.findFirst({
        where: {
          userId, accountId: account.id, direction: "credit", currency, amount: input.amount,
          status: { in: ["confirmed", "pending"] },
          transactionDate: {
            gte: new Date(day.getTime() - windowMs),
            lte: new Date(day.getTime() + windowMs),
          },
        },
        select: { id: true },
      })
      if (nearby)
        throw new PluginRejection("Ya hay abonos del mismo monto y fecha cercana. Verifica en buscar_movimientos y usa vincular_reembolso si es el mismo; si es distinto, concílialo con la cartola")
    }
    const credit = existing ?? await db.transaction.create({ data: {
      userId, accountId: account.id, transactionDate: day,
      description: input.description, amount: input.amount, currency,
      direction: "credit", status: "confirmed", origin: "receipt", creditKind: "reimbursement",
      reviewed: true, externalId,
      reconciliation: { evidence: input.evidence, source: "reimbursement_receipt" },
    } })
    const result = await linkInTransaction(db, userId, {
      expenseId: input.expenseId, creditId: credit.id, amount: input.amount, currency, conversion,
    }, !!input.conversion)
    return { ...result, creditId: credit.id, expenseId: input.expenseId,
      balanceUpdated: false, pendingStatement: credit.origin === "receipt" }
  })
}

/**
 * Deshace un vínculo (WDC-184). Sus efectos en el tope caen por cascada. Un abono que era reembolso
 * y ya no queda cubierto entero vuelve a ingreso del plan. `transactionId`: si viene, el vínculo
 * tiene que tocar ese movimiento (cualquiera de los dos lados).
 */
export async function unlinkReimbursement(userId: string, reimbursementId: string, transactionId?: string) {
  return reimbursementTransaction(async db => {
    const link = await db.expenseReimbursement.findFirst({ where: { id: reimbursementId, userId,
      ...(transactionId ? { OR: [{ expenseId: transactionId }, { creditId: transactionId }] } : {}) } })
    if (!link) throw new PluginReferenceError("reimbursementId")
    // Mismo orden de bloqueo que linkReimbursement.
    await db.$queryRaw`SELECT id FROM "transaction"
      WHERE "userId" = ${userId} AND id IN (${link.expenseId}, ${link.creditId})
      ORDER BY id FOR UPDATE`
    await db.expenseReimbursement.delete({ where: { id: link.id } })
    const credit = await db.transaction.findFirst({ where: { id: link.creditId, userId } })
    if (credit?.creditKind === "reimbursement") {
      const rest = await db.expenseReimbursement.findMany({ where: { creditId: credit.id } })
      if (sumMoney(rest.map(creditUsed), credit.currency as CurrencyCode).toMajor() !== Number(credit.amount))
        await db.transaction.update({ where: { id: credit.id, userId }, data: { creditKind: "income" } })
    }
    return { reimbursementId: link.id, amount: Number(link.amount) }
  })
}

export async function listReimbursementCandidates(userId: string, transactionId: string, rates = exchangeRateProvider) {
  const source = await prisma.transaction.findFirst({ where: { id: transactionId, userId },
    include: { category: true, reimbursementsPaid: true, reimbursementsReceived: true } })
  if (!source) throw new PluginReferenceError("transactionId")
  const isCredit = source.direction === "credit"
  if (source.status !== "confirmed" || source.isInternal ||
      (isCredit && !REIMBURSABLE_CREDIT_KINDS.includes(source.creditKind ?? "")))
    throw new PluginRejection("Solo un gasto, o un abono de ingreso o reembolso, confirmado y no interno se puede vincular")
  if (!isCredit && (source.category?.type !== "expense" || !source.category.isActive))
    throw new PluginRejection("Asigna primero una categoría de gasto activa a la compra")
  const currency = source.currency as CurrencyCode
  const free = Money.of(source.amount.toString(), currency).subtract(isCredit
    ? sumMoney(source.reimbursementsReceived.map(creditUsed), currency)
    : sumMoney(source.reimbursementsPaid.map(link => Number(link.amount)), currency))
  const at = source.transactionDate.getTime()
  const day = 86_400_000
  const [before, after] = isCredit
    ? [CANDIDATES_DAYS_BEFORE, CANDIDATES_DAYS_AFTER] : [CANDIDATES_DAYS_AFTER, CANDIDATES_DAYS_BEFORE]
  // ponytail: el saldo libre se calcula en memoria; la ventana de ~4 meses acota las filas.
  const rows = await prisma.transaction.findMany({
    where: {
      userId, status: "confirmed", isInternal: false,
      transactionDate: { gte: new Date(at - before * day), lte: new Date(at + after * day) },
      // Un par ya vinculado no admite otro vínculo: se corrige deshaciéndolo.
      id: { notIn: isCredit
        ? source.reimbursementsReceived.map(link => link.expenseId)
        : source.reimbursementsPaid.map(link => link.creditId) },
      ...(isCredit
        ? { direction: "debit", category: { userId, type: "expense", isActive: true } }
        : { direction: "credit", creditKind: { in: REIMBURSABLE_CREDIT_KINDS } }),
    },
    include: { category: { select: { name: true } }, account: { select: { name: true } },
      reimbursementsPaid: true, reimbursementsReceived: true },
  })
  const candidates = await Promise.all(rows.map(async row => {
    const rate = row.currency === currency ? null : await rateOfExpense(rates, (isCredit ? row : source).transactionDate)
    return {
      id: row.id, date: row.transactionDate.toISOString().slice(0, 10), description: row.description,
      amount: Number(row.amount), currency: row.currency as CurrencyCode,
      linked: isCredit
        ? row.reimbursementsPaid.reduce((sum, link) => sum + Number(link.amount), 0)
        : row.reimbursementsReceived.reduce((sum, link) => sum + creditUsed(link), 0),
      ...(isCredit ? { categoryName: row.category?.name ?? "" } : { accountName: row.account.name }),
      ...(rate ? { rateDate: rate.date, clpPerUsd: rate.clpPerUsd } : {}),
    }
  }))
  return {
    free: free.toMajor(),
    currency,
    candidates: rankReimbursementCandidates(source.transactionDate.toISOString().slice(0, 10), free.toMajor(),
      candidates, row => {
        if (row.clpPerUsd === null) return false
        const other = Money.of(row.free, row.currency)
        const [expense, credit] = isCredit ? [other, free] : [free, other]
        return reimbursedExpense(expense, credit, row.clpPerUsd ?? 1)?.compare(expense) === 0
      }),
  }
}

/** Opt-in histórico. Preview por defecto; no altera topes ni saldos ni vuelve a sumar dinero. */
export async function normalizeManualReimbursements(input: {
  userId: string; reimbursementIds: string[]; mode: "calendar" | "card_cycle"; apply?: boolean
}) {
  if (!input.reimbursementIds.length) throw new PluginRejection("Indica los vínculos exactos que ya ajustaste manualmente")
  return reimbursementTransaction(async db => {
    if (input.apply) {
      // Lock the expense before taking the snapshot used for the manual marker.
      const links = await db.expenseReimbursement.findMany({
        where: { id: { in: input.reimbursementIds }, userId: input.userId }, select: { expenseId: true },
      })
      for (const id of [...new Set(links.map(r => r.expenseId))].sort())
        await db.$queryRaw`SELECT id FROM "transaction" WHERE id = ${id} FOR UPDATE`
    }
    const rows = await db.expenseReimbursement.findMany({
      where: { id: { in: [...new Set(input.reimbursementIds)] }, userId: input.userId },
      include: { expense: { include: { category: true } }, budgetEffects: true },
    })
    if (rows.length !== new Set(input.reimbursementIds).size) throw new PluginReferenceError("reimbursementIds")
    const settings = { ...await budgetPeriodSettings(db, input.userId), mode: input.mode }
    const changes = []
    for (const row of rows) {
      const current = row.budgetEffects.find(e => e.mode === input.mode)
      if (current?.treatment === "automatic") throw new PluginRejection("Un reembolso automático no se puede marcar como ajuste manual")
      if (!row.expense.category || row.expense.category.type !== "expense" || !row.expense.category.isActive)
        throw new PluginRejection("El gasto debe tener categoría de gasto activa")
      const { year, month } = await currentBudgetPeriod({ periodSettings: settings }, input.userId, row.expense.transactionDate.toISOString().slice(0, 10))
      const effect = { reimbursementId: row.id, mode: input.mode, year, month, categoryId: row.expense.categoryId!, treatment: "manual" }
      changes.push({ ...effect, amount: Number(row.amount), alreadyNormalized: !!current, budgetIncrease: 0 })
      if (input.apply && !current) await db.reimbursementBudgetEffect.create({ data: effect })
    }
    return { applied: !!input.apply, changes }
  })
}
