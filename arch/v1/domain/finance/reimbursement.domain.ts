import type { PeriodMode } from "../../../shared/billing-cycle.ts"
import { toClp } from "./exchange.domain.ts"
import { Money, type CurrencyCode } from "./money.ts"

export type ReimbursementEffect = {
  mode: PeriodMode
  year: number
  month: number
  categoryId: string
  treatment: "automatic" | "manual"
}

export type ReimbursementRead = {
  expenseId: string
  creditId: string
  amount: number
  creditAmount?: number
  effects?: ReimbursementEffect[]
}

export const REIMBURSABLE_CREDIT_KINDS: string[] = ["income", "reimbursement"]

export type ReimbursementConversion = { clpPerUsd: number; date: string }

export type ReimbursementLink = Omit<ReimbursementRead, "effects"> & {
  id: string
  conversion?: ReimbursementConversion
}

export interface ReimbursementReadRepository {
  listForTransactions(userId: string, ids: string[]): Promise<ReimbursementRead[]>
  /** En orden de creación. Si el movimiento no es del usuario, devuelve una lista vacía. */
  listLinksForTransaction(userId: string, transactionId: string): Promise<ReimbursementLink[]>
}

/** Sin marca en este modo conserva el contrato histórico (gasto neto). */
export function usesGrossExpense(row: ReimbursementRead, mode: PeriodMode): boolean {
  return row.effects?.some(effect => effect.mode === mode) ?? false
}

export function creditUsed(link: { amount: unknown; creditAmount?: unknown }): number {
  return Number(link.creditAmount ?? link.amount)
}

export function sumMoney(amounts: number[], currency: CurrencyCode): Money {
  return amounts.reduce((sum, amount) => sum.add(Money.of(amount, currency)), Money.zero(currency))
}

function largestUsdWithin(clp: Money, clpPerUsd: number): Money {
  let usd = Money.fromMinor(Math.floor((clp.toMajor() * 100) / clpPerUsd) + 1, "USD")
  while (usd.isPositive && toClp(usd, clpPerUsd).compare(clp) > 0)
    usd = usd.subtract(Money.fromMinor(1, "USD"))
  return usd
}

export function maxReimbursementCredit(expenseFree: Money, creditCurrency: CurrencyCode, clpPerUsd: number): Money {
  if (expenseFree.currency === creditCurrency) return expenseFree
  const withMargin = Money.fromMinor((toClp(expenseFree, clpPerUsd).minor * BigInt(11)) / BigInt(10), "CLP")
  return creditCurrency === "CLP" ? withMargin : largestUsdWithin(withMargin, clpPerUsd)
}

export function suggestedReimbursementCredit(expenseFree: Money, creditFree: Money, clpPerUsd: number): Money {
  const max = maxReimbursementCredit(expenseFree, creditFree.currency, clpPerUsd)
  if (creditFree.compare(max) <= 0) return creditFree
  if (expenseFree.currency === creditFree.currency) return expenseFree
  const reference = toClp(expenseFree, clpPerUsd)
  if (creditFree.currency === "CLP") return reference
  const below = largestUsdWithin(reference, clpPerUsd)
  if (toClp(below, clpPerUsd).compare(reference) === 0) return below
  const above = below.add(Money.fromMinor(1, "USD"))
  return above.compare(max) <= 0 ? above : below
}

export function reimbursedExpense(expenseFree: Money, credit: Money, clpPerUsd: number): Money | null {
  if (credit.compare(maxReimbursementCredit(expenseFree, credit.currency, clpPerUsd)) > 0) return null
  if (credit.currency === expenseFree.currency) return credit
  const received = toClp(credit, clpPerUsd)
  if (received.compare(toClp(expenseFree, clpPerUsd)) >= 0) return expenseFree
  return expenseFree.currency === "CLP" ? received : largestUsdWithin(received, clpPerUsd)
}

export function compareReimbursement(expense: Money, credit: Money, clpPerUsd: number) {
  const expenseClp = toClp(expense, clpPerUsd)
  const creditClp = toClp(credit, clpPerUsd)
  return {
    expenseClp: expenseClp.toMajor(),
    creditClp: creditClp.toMajor(),
    differenceClp: creditClp.subtract(expenseClp).toMajor(),
  }
}
