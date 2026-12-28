
import type {
  Account,
  CategoryLimit,
  CategoryType,
  MonthlyBudget,
  Transaction,
  CategoryStatus,
} from "../../domain/finance/finance.domain.ts"
import type { PaceFrequency } from "../../domain/finance/pace.domain.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import { daysOf, inPeriod, type PeriodRange } from "../../../shared/billing-cycle.ts"
import { expectedAt, incomeProgress, occurrencesIn, type IncomeSource } from "../../domain/finance/income-source.domain.ts"

export function inRange(date: Date, range: PeriodRange): boolean {
  return inPeriod(date.toISOString(), range)
}

export function isPlanIncome(
  t: Pick<Transaction, "direction" | "status" | "isInternal" | "creditKind" | "origin">
): boolean {
  return (
    t.direction === "credit" &&
    t.creditKind === "income" &&
    t.status === "confirmed" &&
    !t.isInternal &&
    t.origin !== "system"
  )
}

type SourceCredits = {
  source: IncomeSource
  occurrences: string[]
  expected: Money
  received: Money
  credits: Transaction[]
}

export type SourceIncome = SourceCredits & ReturnType<typeof incomeProgress>

export function planIncome(
  transactions: readonly Transaction[],
  range: PeriodRange,
  currency: CurrencyCode,
  sources: readonly IncomeSource[] = [],
  today = range.end
) {
  const closed = range.end < today
  const bySource = new Map<string, SourceCredits>()
  for (const source of sources) {
    if (source.currency !== currency) continue
    const occurrences = occurrencesIn(source, range)
    if (occurrences.length === 0) continue
    const expected = occurrences.reduce((sum, day) => sum.add(expectedAt(source, day)), Money.zero(currency))
    bySource.set(source.id, { source, occurrences, expected, received: Money.zero(currency), credits: [] })
  }
  const loose: Transaction[] = []
  for (const t of transactions) {
    if (!isPlanIncome(t) || t.amount.currency !== currency || !inRange(t.date, range)) continue
    const s = t.incomeSourceId ? bySource.get(t.incomeSourceId) : undefined
    if (!s) {
      loose.push(t)
      continue
    }
    s.received = s.received.add(t.amount)
    s.credits.push(t)
  }
  const rows: SourceIncome[] = [...bySource.values()].map(s => ({
    ...s, ...incomeProgress(s.expected, s.received, closed),
  }))
  const extra = loose.reduce((sum, t) => sum.add(t.amount), Money.zero(currency))
  return {
    sources: rows, loose, closed,
    total: rows.reduce((sum, s) => sum.add(s.contribution), extra),
    expected: rows.reduce((sum, s) => sum.add(s.expected), Money.zero(currency)),
    received: rows.reduce((sum, s) => sum.add(s.received), extra),
    pending: rows.reduce((sum, s) => sum.add(s.pending), Money.zero(currency)),
  }
}

export function incomeOfPeriod(
  transactions: readonly Transaction[],
  range: PeriodRange,
  currency: CurrencyCode,
  sources: readonly IncomeSource[] = [],
  today = range.end
): Money {
  return planIncome(transactions, range, currency, sources, today).total
}

export function computeActiveCash(
  accounts: Account[],
  currency: CurrencyCode
): Money {
  return accounts
    .filter(
      (a) =>
        a.accountType === "checking" &&
        a.currency === currency &&
        a.balance.isPositive
    )
    .reduce((sum, a) => sum.add(a.balance), Money.zero(currency))
}

export function computeOverdraftDebt(
  accounts: Account[],
  currency: CurrencyCode
): Money {
  return accounts
    .filter(
      (a) =>
        a.accountType === "checking" &&
        a.currency === currency &&
        a.balance.isNegative
    )
    .reduce((sum, a) => sum.add(a.balance.negate()), Money.zero(currency))
}

export function computeNetPosition(
  accounts: Account[],
  currency: CurrencyCode
): Money {
  return computeActiveCash(accounts, currency).subtract(
    computeOverdraftDebt(accounts, currency)
  )
}

export function creditCardDebts(
  accounts: Account[]
): { account: Account; debt: Money }[] {
  return accounts
    .filter((a) => a.accountType === "credit_card" && a.balance.isNegative)
    .map((a) => ({ account: a, debt: a.balance.negate() }))
}

export function computeCategoryUsage(
  categoryId: string,
  limit: Money,
  transactions: Transaction[],
  range: PeriodRange,
  direction: "debit" | "credit" = "debit"
): { used: Money; available: Money } {
  const used = transactions
    .filter(
      (t) =>
        t.categoryId === categoryId &&
        t.direction === direction &&
        t.status === "confirmed" &&
        !t.isInternal &&
        t.amount.currency === limit.currency &&
        inRange(t.date, range)
    )
    .reduce((sum, t) => sum.add(t.amount), Money.zero(limit.currency))
  return { used, available: limit.subtract(used) }
}

export function computeCategoryCommitted(
  categoryId: string,
  currency: CurrencyCode,
  transactions: Transaction[],
  range: PeriodRange,
  direction: "debit" | "credit" = "debit"
): Money {
  return transactions
    .filter(
      (t) =>
        t.categoryId === categoryId &&
        t.direction === direction &&
        t.status === "pending" &&
        !t.isInternal &&
        t.amount.currency === currency &&
        inRange(t.date, range)
    )
    .reduce((sum, t) => sum.add(t.amount), Money.zero(currency))
}

export function pacePeriod(
  today: string,
  frequency: PaceFrequency,
  range: PeriodRange,
  cycleAligned = false
): PeriodRange {
  if (frequency === "daily") return { start: today, end: today }
  if (cycleAligned) {
    const elapsed = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${range.start}T00:00:00Z`)) / 86400000)
    const firstDay = new Date(`${range.start}T00:00:00Z`)
    firstDay.setUTCDate(firstDay.getUTCDate() + Math.floor(elapsed / 7) * 7)
    const lastDay = new Date(firstDay)
    lastDay.setUTCDate(lastDay.getUTCDate() + 6)
    return { start: firstDay.toISOString().slice(0, 10), end: lastDay.toISOString().slice(0, 10) < range.end ? lastDay.toISOString().slice(0, 10) : range.end }
  }
  const monday = new Date(`${today}T00:00:00Z`)
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  const sunday = new Date(monday)
  sunday.setUTCDate(sunday.getUTCDate() + 6)
  const day = (d: Date) => d.toISOString().slice(0, 10)
  return {
    start: day(monday) > range.start ? day(monday) : range.start,
    end: day(sunday) < range.end ? day(sunday) : range.end,
  }
}

export function isPaceSpend(t: Transaction): boolean {
  return (
    t.direction === "debit" &&
    t.status === "confirmed" &&
    !t.isInternal &&
    !t.recurringTemplateId &&
    !t.installmentItemId
  )
}

export function computeCategoryPace(
  categoryId: string,
  available: Money,
  transactions: Transaction[],
  today: string,
  frequency: PaceFrequency,
  range: PeriodRange,
  cycleAligned = false
): { spent: Money; budget: Money } {
  const period = pacePeriod(today, frequency, range, cycleAligned)
  const spent = transactions
    .filter(
      (t) =>
        t.categoryId === categoryId &&
        isPaceSpend(t) &&
        t.amount.currency === available.currency &&
        inRange(t.date, period)
    )
    .reduce((sum, t) => sum.add(t.amount), Money.zero(available.currency))
  const availableAtStart = available.add(spent)
  const daysFromStart = daysOf({ start: period.start, end: range.end }).length
  const periodDays = daysOf(period).length
  const dailyMajor = Math.floor(availableAtStart.toMajor() / daysFromStart)
  const budget = Money.of(
    Math.max(0, dailyMajor) * periodDays,
    available.currency
  )
  return { spent, budget }
}

export function paceStatus(
  spent: Money,
  budget: Money
): "ok" | "alerta" | "excedido" {
  if (!budget.isPositive) return spent.isPositive ? "excedido" : "ok"
  const ratio = Number(spent.minor) / Number(budget.minor)
  if (ratio > 1) return "excedido"
  if (ratio >= 0.8) return "alerta"
  return "ok"
}

export function categoryStatus(used: Money, limit: Money): CategoryStatus {
  if (limit.isZero) return used.isPositive ? "excedido" : "bueno"
  const cmp = used.compare(limit)
  if (cmp > 0) return "excedido"
  if (cmp === 0) return "completado"
  const ratio = Number(used.minor) / Number(limit.minor)
  return ratio <= 0.5 ? "bueno" : "moderado"
}

const monthIndex = (year: number, month: number) => year * 12 + (month - 1)

export function latestUpTo<T extends { year: number; month: number }>(
  records: T[],
  year: number,
  month: number
): T | undefined {
  const target = monthIndex(year, month)
  return records
    .filter((r) => monthIndex(r.year, r.month) <= target)
    .sort(
      (a, b) => monthIndex(b.year, b.month) - monthIndex(a.year, a.month)
    )[0]
}

export function effectiveLimit(
  limits: CategoryLimit[],
  categoryId: string,
  year: number,
  month: number
): Money {
  const base = (
    latestUpTo(
      limits.filter((l) => l.categoryId === categoryId && !l.periodOnly),
      year,
      month
    )?.limit ?? Money.zero("CLP")
  )
  return limits
    .filter(l => l.categoryId === categoryId && l.periodOnly && l.year === year && l.month === month)
    .reduce((total, l) => total.add(l.limit), base)
}

export function effectiveGlobalLimit(
  budgets: MonthlyBudget[],
  year: number,
  month: number
): Money | null {
  return effectiveGlobalBudget(budgets, year, month)?.globalLimit ?? null
}

export function effectiveGlobalBudget(
  budgets: MonthlyBudget[],
  year: number,
  month: number
): MonthlyBudget | null {
  return latestUpTo(budgets, year, month) ?? null
}

export function remainingToAllocate(
  globalLimit: Money | null,
  allocated: Money
): Money | null {
  return globalLimit === null ? null : globalLimit.subtract(allocated)
}

export function computeCapsOverspend(
  categories: { type: CategoryType; used: Money; limit: Money }[],
  currency: CurrencyCode
): Money {
  if (!categories.some((c) => c.type === "expense" && c.limit.isPositive)) return Money.zero(currency)
  return categories
    .filter(
      (c) =>
        c.type === "expense" &&
        c.limit.currency === currency
    )
    .reduce((sum, c) => {
      const over = c.used.subtract(c.limit)
      return over.isPositive ? sum.add(over) : sum
    }, Money.zero(currency))
}

export function computeMonthOverspend(
  spent: Money,
  globalLimit: Money | null
): Money {
  if (globalLimit === null) return Money.zero(spent.currency)
  const over = spent.subtract(globalLimit)
  return over.isPositive ? over : Money.zero(spent.currency)
}

export function isInPlan(c: { limit: number; used: number; committed: number }): boolean {
  return c.limit > 0 || c.used > 0 || c.committed > 0
}

export function computeSpendable(input: {
  margin: number
  allocated: number
  spent: number
  committed: number
}): { amount: number; margin: number; plannedLeft: number; limitedBy: "margin" | "plan" } {
  const plannedLeft = input.allocated - input.spent - input.committed
  const hasPlan = input.allocated > 0
  const limitedBy = !hasPlan || input.margin < plannedLeft ? "margin" : "plan"
  return {
    amount: hasPlan ? Math.min(input.margin, plannedLeft) : input.margin,
    margin: input.margin,
    plannedLeft,
    limitedBy,
  }
}

export function computeGlobalPaceDaily(
  transactions: Transaction[],
  range: PeriodRange,
  currency: CurrencyCode
): number[] {
  const days = daysOf(range)
  const index = new Map(days.map((d, i) => [d, i]))
  const out = new Array<number>(days.length).fill(0)
  for (const t of transactions) {
    if (!isPaceSpend(t) || t.amount.currency !== currency) continue
    const i = index.get(t.date.toISOString().slice(0, 10))
    if (i !== undefined) out[i] += t.amount.toMajor()
  }
  return out
}
