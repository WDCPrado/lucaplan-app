
import type { AccountType } from "./finance.domain.ts"
import { type CurrencyCode, Money } from "./money.ts"
import { closingOf, type ClosingOverrides, type PeriodRange } from "../../../shared/billing-cycle.ts"


export const INSTALLMENT_KINDS = ["card", "loan"] as const
export type InstallmentKind = (typeof INSTALLMENT_KINDS)[number]

export type InstallmentPlan = {
  id: string
  userId: string
  kind: InstallmentKind
  accountId: string
  categoryId: string
  sourceTransactionId: string | null
  projected?: boolean
  projectedRecurringId?: string | null
  projectedRecurringKey?: string | null
  description: string
  totalAmount: Money
  currency: CurrencyCode
  installmentsCount: number
  startDate: Date
  dayOfMonth: number
  tolerancePct: number
  completedAt: Date | null
  items: InstallmentItem[]
}

export type InstallmentItem = {
  id: string
  index: number
  dueDate: Date
  amount: Money
  transactionId: string | null
  paidOutsideApp: boolean
  manualTransaction?: boolean
}


export type NewInstallmentPlan = {
  userId: string
  kind: InstallmentKind
  accountId: string
  categoryId: string
  sourceTransactionId: string | null
  projected?: boolean
  projectedRecurringId?: string | null
  projectedRecurringKey?: string | null
  description: string
  totalAmount: Money
  installmentsCount: number
  startDate: Date
  dayOfMonth: number
  tolerancePct: number
}

export function replacesRecurringOccurrence(plan: InstallmentPlan, recurringId: string | null | undefined, key: string | null | undefined): boolean {
  return Boolean(recurringId && key && plan.projectedRecurringId === recurringId && plan.projectedRecurringKey === key)
}

export function assertConfirmedInstallmentPlan(plan: InstallmentPlan): void {
  if (plan.projected) throw new InvalidInstallmentPlanError("La compra proyectada debe confirmarse antes de registrar una cuota")
}


export type ItemStatus = "paid" | "outside_app" | "billed" | "overdue" | "upcoming"

export function itemStatus(
  item: InstallmentItem,
  today: Date,
  plan: Pick<InstallmentPlan, "kind" | "projected">
): ItemStatus {
  if (item.transactionId) return "paid"
  if (item.paidOutsideApp) return "outside_app"
  if (plan.projected || !isAfterDay(today, item.dueDate)) return "upcoming"
  return plan.kind === "card" ? "billed" : "overdue"
}

export function isSettled(item: InstallmentItem): boolean {
  return item.transactionId !== null || item.paidOutsideApp
}


export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function isAfterDay(a: Date, b: Date): boolean {
  return (
    Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()) >
    Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate())
  )
}

export function isInstallmentPayable(dueDate: Date, today: string): boolean {
  return dueDate.toISOString().slice(0, 10) <= today
}

export function assertInstallmentPayable(dueDate: Date, today: string, paymentDate?: Date): void {
  if (!isInstallmentPayable(dueDate, today))
    throw new InvalidInstallmentPlanError("No puedes generar una cuota que todavía no vence")
  if (paymentDate && paymentDate.toISOString().slice(0, 10) > today)
    throw new InvalidInstallmentPlanError("No puedes registrar un pago con fecha futura")
}

export function validatedPaidIndexes(
  indexes: readonly number[],
  dates: readonly Date[],
  startIndex: number,
  today: string
): Set<number> {
  if (startIndex > 1) assertInstallmentPayable(dates[startIndex - 2], today)
  const paid = new Set(indexes)
  for (const index of paid) {
    if (!Number.isInteger(index) || index < startIndex || index > dates.length)
      throw new InvalidInstallmentPlanError(
        `Marca solo cuotas entre la ${startIndex} y la ${dates.length}`
      )
    assertInstallmentPayable(dates[index - 1], today)
  }
  return paid
}

export function assertLoanPaymentMove(kind: InstallmentKind): void {
  if (kind !== "loan")
    throw new InvalidInstallmentPlanError(
      "Solo puedes soltar pagos de préstamos o moverlos entre cuotas de préstamos"
    )
}

export function schedule(
  startDate: Date,
  dayOfMonth: number,
  count: number,
  startIndex = 1,
  calendar?: { kind: InstallmentKind; overrides: ClosingOverrides; holidays?: readonly string[] }
): Date[] {
  const dates: Date[] = []
  for (let i = 1; i <= count; i++) {
    const year = startDate.getUTCFullYear()
    const month = startDate.getUTCMonth() + (i - startIndex)
    const d = new Date(Date.UTC(year, month, 1))
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth() + 1
    dates.push(
      calendar?.kind === "card"
        ? new Date(closingOf(y, m, calendar.overrides, calendar.holidays).date)
        : new Date(Date.UTC(y, m - 1, Math.min(dayOfMonth, lastDayOfMonth(y, m))))
    )
  }
  return dates
}

export function splitAmount(total: Money, count: number): Money[] {
  const n = BigInt(count)
  const base = total.minor / n
  const remainder = total.minor - base * n
  return Array.from({ length: count }, (_, i) =>
    Money.fromMinor(
      i === count - 1 ? base + remainder : base,
      total.currency
    )
  )
}


export function nextDueItem(
  plan: InstallmentPlan,
  paymentDate: Date
): InstallmentItem | null {
  return (
    [...plan.items]
      .sort((a, b) => a.index - b.index)
      .find((i) => !isSettled(i) && !isAfterDay(i.dueDate, paymentDate)) ?? null
  )
}

export function isReplaceableByEmail(item: InstallmentItem): boolean {
  return item.transactionId !== null && item.manualTransaction === true
}

export const REPLACE_WINDOW_DAYS = 10
export const REPLACE_WITH_NUMBER_WINDOW_DAYS = 31

function daysApart(a: Date, b: Date): number {
  const dayOf = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  return Math.abs(dayOf(a) - dayOf(b)) / 86_400_000
}

function loanItemFor(plan: InstallmentPlan, date: Date): InstallmentItem | null {
  const nearest = [...plan.items]
    .sort((a, b) => a.index - b.index)
    .reduce<InstallmentItem | null>(
      (best, i) =>
        best === null || daysApart(i.dueDate, date) < daysApart(best.dueDate, date) ? i : best,
      null
    )
  if (
    nearest &&
    isReplaceableByEmail(nearest) &&
    daysApart(nearest.dueDate, date) <= REPLACE_WINDOW_DAYS
  )
    return nearest
  return nextDueItem(plan, date)
}

function inLoanPeriod(item: InstallmentItem, payment: LoanPayment): boolean {
  return daysApart(item.dueDate, payment.date) <= REPLACE_WITH_NUMBER_WINDOW_DAYS
}

export function itemForPayment(
  plan: InstallmentPlan,
  payment: LoanPayment
): InstallmentItem | null {
  if (payment.installmentNumber !== null) {
    const named = plan.items.find((i) => i.index === payment.installmentNumber)
    if (!named || !inLoanPeriod(named, payment)) return null
    return !isSettled(named) || isReplaceableByEmail(named) ? named : null
  }
  return loanItemFor(plan, payment.date)
}

export function toleranceRange(expected: Money, tolerancePct: number): {
  min: Money
  max: Money
} {
  const delta =
    (expected.minor * BigInt(Math.round(tolerancePct))) / BigInt(100)
  return {
    min: Money.fromMinor(expected.minor - delta, expected.currency),
    max: Money.fromMinor(expected.minor + delta, expected.currency),
  }
}

export type LoanPayment = {
  accountId: string
  amount: Money
  date: Date
  installmentNumber: number | null
}

export function amountDistance(payment: Money, expected: Money): bigint {
  const d = payment.minor - expected.minor
  return d < BigInt(0) ? -d : d
}

function loanTakesPayment(
  plan: InstallmentPlan,
  item: InstallmentItem,
  payment: LoanPayment
): boolean {
  if (plan.completedAt !== null) {
    if (!isReplaceableByEmail(item)) return false
    if (payment.installmentNumber !== null) return payment.installmentNumber === item.index
  }
  const { min, max } = toleranceRange(item.amount, plan.tolerancePct)
  return payment.amount.compare(min) >= 0 && payment.amount.compare(max) <= 0
}

export function pickLoanItemFor(
  payment: LoanPayment,
  plans: InstallmentPlan[]
): { plan: InstallmentPlan; item: InstallmentItem } | null {
  const candidates = plans.flatMap((plan) => {
    if (
      plan.kind !== "loan" ||
      plan.accountId !== payment.accountId ||
      plan.currency !== payment.amount.currency
    ) return []
    const named = payment.installmentNumber === null ? null : itemForPayment(plan, payment)
    const due = named && isReplaceableByEmail(named) ? named : loanItemFor(plan, payment.date)
    const item = due && inLoanPeriod(due, payment) ? due : named
    if (!item || (plan.completedAt !== null && !loanTakesPayment(plan, item, payment))) return []
    return [{ plan, item, named }]
  })
  const useNumber = candidates.length === 1 && payment.installmentNumber !== null
  const eligible = candidates.flatMap(({ plan, item, named }) => {
    const selected = useNumber ? named : item
    if (!selected || (plan.completedAt === null && !loanTakesPayment(plan, selected, payment))) return []
    return [{ plan, item: selected, distance: amountDistance(payment.amount, selected.amount) }]
  })
  if (eligible.length === 0) return null

  const best = eligible.reduce((min, c) => (c.distance < min ? c.distance : min), eligible[0].distance)
  const closest = eligible.filter((c) => c.distance === best)
  const winners = closest.length === 1
    ? closest
    : closest.filter((c) => c.item.index === payment.installmentNumber)
  if (winners.length !== 1) return null
  const { plan, item } = winners[0]
  return { plan, item }
}

export function pickLoanPlanFor(
  payment: LoanPayment,
  plans: InstallmentPlan[]
): InstallmentPlan | null {
  return pickLoanItemFor(payment, plans)?.plan ?? null
}

export type LinkCandidate = {
  transactionId: string
  description: string
  amount: Money
  date: Date
  accountName: string
  categoryId: string | null
}


export function outstanding(plan: InstallmentPlan, paidAmounts: Money[]): Money {
  return paidAmounts.reduce((rest, paid) => rest.subtract(paid), plan.totalAmount)
}

export function progress(plan: InstallmentPlan): {
  settled: number
  total: number
} {
  return {
    settled: plan.items.filter(isSettled).length,
    total: plan.installmentsCount,
  }
}

export function dueUnsettledItems(
  plan: InstallmentPlan,
  range: PeriodRange
): InstallmentItem[] {
  return plan.items.filter((i) => {
    const day = i.dueDate.toISOString().slice(0, 10)
    return !isSettled(i) && day >= range.start && day <= range.end
  })
}

export function committedForMonth(
  plan: InstallmentPlan,
  range: PeriodRange
): Money {
  return dueUnsettledItems(plan, range).reduce(
    (sum, i) => sum.add(i.amount),
    Money.zero(plan.currency)
  )
}

export function isComplete(plan: InstallmentPlan): boolean {
  return (
    plan.items.length === plan.installmentsCount && plan.items.every(isSettled)
  )
}


export function accountAllowsKind(
  kind: InstallmentKind,
  accountType: AccountType
): boolean {
  if (kind === "card") return accountType === "credit_card"
  return true
}

export function isValidTolerance(pct: number): boolean {
  return Number.isInteger(pct) && pct >= 0 && pct <= 100
}

export function requiresExactSplit(kind: InstallmentKind): boolean {
  return kind === "card"
}

export function splitMatchesTotal(total: Money, amounts: Money[]): boolean {
  const sum = amounts.reduce((a, b) => a.add(b), Money.zero(total.currency))
  return sum.compare(total) === 0
}


export interface InstallmentPlanRepository {
  listByUser(userId: string): Promise<InstallmentPlan[]>
  listActiveByAccount(
    accountId: string,
    kind: InstallmentKind
  ): Promise<InstallmentPlan[]>
  listLoanPlansForPayment(accountId: string): Promise<InstallmentPlan[]>
  findById(id: string): Promise<InstallmentPlan | null>
  findByTransaction(transactionId: string): Promise<InstallmentPlan | null>
  create(
    input: NewInstallmentPlan,
    items: { index: number; dueDate: Date; amount: Money }[]
  ): Promise<InstallmentPlan>
  delete(id: string, restoreSourceTransactionId?: string | null): Promise<void>
  registerItemTransaction(
    plan: InstallmentPlan,
    itemId: string,
    date: Date,
    amount: Money
  ): Promise<boolean>
  adoptTransaction(
    plan: InstallmentPlan,
    itemId: string,
    transactionId: string
  ): Promise<boolean>
  markPaidOutsideApp(itemIds: string[]): Promise<void>
  updateItems(
    updates: { itemId: string; dueDate?: Date; amount: Money }[],
    expectedPlan: InstallmentPlan
  ): Promise<void>
  setCategory(planId: string, categoryId: string): Promise<void>
  markCompleted(planId: string, at: Date): Promise<void>
  reopen(planId: string): Promise<void>
  confirmProjection?(plan: InstallmentPlan, transactionId: string, sourceAmount: Money, total: Money, amounts: Money[]): Promise<void>
  neutralizeSourceTransaction(
    planId: string,
    transactionId: string
  ): Promise<void>
  listUnclaimedLoanPayments(
    userId: string,
    accountId: string
  ): Promise<(LoanPayment & { transactionId: string })[]>
  listLinkCandidates(
    userId: string,
    around: Date,
    accountId?: string
  ): Promise<LinkCandidate[]>
  unlinkTransaction(transactionId: string): Promise<void>
  moveItemTransaction(
    transactionId: string,
    to: { plan: InstallmentPlan; itemId: string } | null,
    from: { plan: InstallmentPlan; itemId: string }
  ): Promise<void>
}


export class InvalidInstallmentPlanError extends Error {
  constructor(message = "Plan de cuotas inválido") {
    super(message)
    this.name = "InvalidInstallmentPlanError"
  }
}

export class InstallmentAccountMismatchError extends Error {
  constructor() {
    super("Las cuotas de tarjeta requieren una cuenta de crédito")
    this.name = "InstallmentAccountMismatchError"
  }
}

export class InstallmentSplitMismatchError extends Error {
  constructor() {
    super("Los montos de las cuotas deben sumar el total del plan")
    this.name = "InstallmentSplitMismatchError"
  }
}

export class InstallmentItemAlreadySettledError extends Error {
  constructor() {
    super("Esta cuota ya está registrada y no puede modificarse")
    this.name = "InstallmentItemAlreadySettledError"
  }
}

export class InstallmentCategoryRequiredError extends Error {
  constructor() {
    super("Un movimiento de un plan de cuotas no puede quedar sin categoría")
    this.name = "InstallmentCategoryRequiredError"
  }
}

export class InstallmentAmountReadOnlyError extends Error {
  constructor() {
    super("El monto de una cuota se edita en su plan de cuotas")
    this.name = "InstallmentAmountReadOnlyError"
  }
}

export class InstallmentPlanNotFoundError extends Error {
  constructor(id: string) {
    super(`Plan de cuotas no encontrado: ${id}`)
    this.name = "InstallmentPlanNotFoundError"
  }
}
