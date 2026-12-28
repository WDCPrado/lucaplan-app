
import {
  BANK_ORIGINS,
  type Direction,
  type Transaction,
} from "./finance.domain.ts"
import { equivalentBankText } from "./bank-text.ts"
import { type CurrencyCode } from "./money.ts"
import { Money } from "./money.ts"


export const PERIODICITIES = ["monthly", "biweekly", "yearly"] as const
export type Periodicity = (typeof PERIODICITIES)[number]

export type RecurringTemplate = {
  id: string
  userId: string
  accountId: string
  categoryId: string
  label: string
  description: string
  direction: Direction
  baseAmount: Money
  currency: CurrencyCode
  tolerancePct: number
  periodicity: Periodicity
  dayOfMonth: number | null
  startDate: Date
  endDate: Date | null
  isActive: boolean
  url: string | null
}


export type NewRecurringTemplate = {
  userId: string
  accountId: string
  categoryId: string
  label: string
  description: string
  direction: Direction
  baseAmount: Money
  tolerancePct: number
  periodicity: Periodicity
  dayOfMonth: number | null
  startDate: Date
  endDate: Date | null
  url: string | null
}

export type UpdateRecurringTemplate = Omit<
  NewRecurringTemplate,
  "userId" | "description"
> & {
  id: string
  isActive: boolean
}


const pad2 = (n: number) => String(n).padStart(2, "0")
const MS_PER_DAY = 86_400_000

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}


function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate())
  return Math.floor((b - a) / MS_PER_DAY)
}

export const RECURRING_MATCH_WINDOW_DAYS = 10

export function periodKeyFor(template: Pick<RecurringTemplate, "periodicity" | "startDate">, date: Date): string {
  switch (template.periodicity) {
    case "monthly":
      return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`
    case "yearly":
      return String(date.getUTCFullYear())
    case "biweekly": {
      const index = Math.floor(daysBetween(template.startDate, date) / 14)
      return `${template.startDate.getUTCFullYear()}-Q${pad2(index)}`
    }
  }
}

export function sameFrequency(key: string, frequency: Periodicity): boolean {
  const original = key.includes("-Q") ? "biweekly" : key.includes("-") ? "monthly" : "yearly"
  return original === frequency
}

export function executionDateFor(
  template: RecurringTemplate,
  periodKey: string
): Date {
  const start = template.startDate
  if (template.periodicity === "biweekly") {
    const index = Number(periodKey.split("Q")[1] ?? 0)
    return new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + index * 14)
    )
  }
  const [yearPart, monthPart] = periodKey.split("-")
  const year = Number(yearPart)
  const month = monthPart ? Number(monthPart) : start.getUTCMonth() + 1
  const day = template.dayOfMonth ?? start.getUTCDate()
  return new Date(Date.UTC(year, month - 1, Math.min(day, lastDayOfMonth(year, month))))
}


function isAfterDay(a: Date, b: Date): boolean {
  return daysBetween(b, a) > 0
}

export function hasEnded(
  template: Pick<RecurringTemplate, "endDate">,
  date: Date
): boolean {
  return template.endDate !== null && isAfterDay(date, template.endDate)
}

export function periodIsWithinValidity(
  template: RecurringTemplate,
  executionDate: Date
): boolean {
  return (
    !isAfterDay(template.startDate, executionDate) &&
    !hasEnded(template, executionDate)
  )
}

export function canReactivate(
  template: Pick<RecurringTemplate, "endDate">,
  today: Date
): boolean {
  return !hasEnded(template, today)
}


export function toleranceRange(
  template: Pick<RecurringTemplate, "baseAmount" | "tolerancePct">
): {
  min: Money
  max: Money
} {
  const base = template.baseAmount.minor
  const tol = BigInt(Math.round(template.tolerancePct))
  const delta = (base * tol) / BigInt(100)
  return {
    min: Money.fromMinor(base - delta, template.baseAmount.currency),
    max: Money.fromMinor(base + delta, template.baseAmount.currency),
  }
}

export type MovementForMatch = {
  description: string
  amount: Money
  direction: Direction
}

export function matchesTemplate(
  movement: MovementForMatch,
  template: RecurringTemplate
): boolean {
  return (
    matchesAmount(movement, template) &&
    equivalentBankText(movement.description, template.description)
  )
}

export function matchesTemplateText(description: string, template: RecurringTemplate): boolean {
  return !template.description.trim() || equivalentBankText(description, template.description)
}

export function matchesAmount(
  movement: MovementForMatch,
  template: RecurringTemplate
): boolean {
  if (!template.isActive) return false
  if (movement.direction !== template.direction) return false
  if (movement.amount.currency !== template.baseAmount.currency) return false
  const { min, max } = toleranceRange(template)
  return movement.amount.compare(min) >= 0 && movement.amount.compare(max) <= 0
}

export function periodsAround(
  template: RecurringTemplate,
  date: Date
): { periodKey: string; executionDate: Date }[] {
  const keys = new Set<string>()
  for (let i = -RECURRING_MATCH_WINDOW_DAYS; i <= RECURRING_MATCH_WINDOW_DAYS; i++)
    keys.add(periodKeyFor(template, new Date(date.getTime() + i * MS_PER_DAY)))
  return [...keys]
    .map((periodKey) => ({ periodKey, executionDate: executionDateFor(template, periodKey) }))
    .filter(
      ({ executionDate }) =>
        Math.abs(daysBetween(executionDate, date)) <= RECURRING_MATCH_WINDOW_DAYS &&
        periodIsWithinValidity(template, executionDate)
    )
    .sort((a, b) => a.executionDate.getTime() - b.executionDate.getTime())
}

export function rankTemplatesFor(
  movement: MovementForMatch,
  templates: RecurringTemplate[]
): RecurringTemplate[] {
  const abs = (v: bigint): bigint => (v < BigInt(0) ? -v : v)
  const width = (x: RecurringTemplate) => {
    const { min, max } = toleranceRange(x)
    return max.minor - min.minor
  }
  const gap = (x: RecurringTemplate) =>
    abs(movement.amount.minor - x.baseAmount.minor)
  return templates
    .filter((t) => matchesTemplate(movement, t))
    .sort((a, b) => {
      const d = width(a) - width(b)
      if (d !== BigInt(0)) return d < BigInt(0) ? -1 : 1
      const g = gap(a) - gap(b)
      return g < BigInt(0) ? -1 : g > BigInt(0) ? 1 : 0
    })
}

export function pickTemplateFor(
  movement: MovementForMatch,
  templates: RecurringTemplate[]
): RecurringTemplate | null {
  return rankTemplatesFor(movement, templates)[0] ?? null
}


export function assertRecurringDirection(direction: Direction, existing?: Direction): void {
  if (direction === (existing ?? "debit")) return
  if (direction === "credit")
    throw new InvalidRecurringTemplateError("Para registrar un ingreso, crea un ingreso programado")
  throw new InvalidRecurringTemplateError("No puedes convertir un ingreso recurrente en gasto")
}

export function assertRecurringSource(source: Transaction, accountId: string, currency: CurrencyCode): void {
  if (source.recurringTemplateId)
    throw new InvalidRecurringTemplateError("El movimiento ya es el cobro de una recurrente")
  if (source.installmentItemId)
    throw new InvalidRecurringTemplateError("El movimiento ya paga una cuota")
  assertRecurringDirection(source.direction)
  if (source.status !== "confirmed" || source.isInternal)
    throw new InvalidRecurringTemplateError("Elige un gasto confirmado que no sea un movimiento interno")
  if (source.accountId !== accountId || source.amount.currency !== currency)
    throw new InvalidRecurringTemplateError("El gasto debe corresponder a la misma cuenta y moneda de la recurrente")
}

export function isValidTolerance(pct: number): boolean {
  return Number.isInteger(pct) && pct >= 0 && pct <= 100
}

export function requiresDayOfMonth(periodicity: Periodicity): boolean {
  return periodicity !== "biweekly"
}


export const isFromBank = (tx: { origin?: string | null }): boolean =>
  (BANK_ORIGINS as readonly string[]).includes(tx.origin ?? "")

function movementRejection(tx: Transaction, template: RecurringTemplate): string | null {
  if (tx.direction !== template.direction)
    return template.direction === "debit"
      ? "Un ingreso no puede ser el cobro de una recurrente de gasto"
      : "Un gasto no puede ser el cobro de una recurrente de ingreso"
  if (!isFromBank(tx))
    return "Solo se pueden elegir movimientos que vinieron del banco"
  if (tx.status !== "confirmed")
    return "El movimiento todavía no está confirmado"
  if (tx.isInternal)
    return "Un movimiento interno no puede ser el cobro de una recurrente"
  if (tx.recurringTemplateId)
    return "El movimiento ya es el cobro de una recurrente"
  if (tx.installmentItemId) return "El movimiento ya es la cuota de un plan"
  if (tx.amount.currency !== template.currency)
    return "El movimiento está en otra moneda que la recurrente"
  return null
}

export function isPossibleRecurringPayment(
  tx: Transaction,
  template: RecurringTemplate,
  periodKey: string,
  today: Date
): boolean {
  return (
    tx.userId === template.userId &&
    tx.accountId === template.accountId &&
    tx.categoryId === template.categoryId &&
    tx.direction === "debit" &&
    !isAfterDay(tx.date, today) &&
    !hasEnded(template, today) &&
    periodKeyFor(template, today) === periodKey &&
    !movementRejection(tx, template) &&
    !matchesTemplateText(tx.description, template) &&
    matchesAmount(tx, template) &&
    periodsAround(template, tx.date).some((p) => p.periodKey === periodKey)
  )
}

export function paymentCandidateRejection(
  tx: Transaction,
  template: RecurringTemplate,
  periodKey: string
): string | null {
  const rejection = movementRejection(tx, template)
  if (rejection) return rejection
  if (!matchesTemplateText(tx.description, template))
    return "El texto del movimiento no es el de la recurrente"
  if (!canPayPeriod(template, periodKey, tx.date))
    return `Ese cargo es del ${civilDayLabel(tx.date)}, antes del cobro de este período (vence el ${civilDayLabel(executionDateFor(template, periodKey))})`
  if (!matchesAmount(tx, template))
    return "El monto no está dentro de la tolerancia de la recurrente"
  return null
}

export function canPayPeriod(
  template: RecurringTemplate,
  periodKey: string,
  date: Date
): boolean {
  return daysBetween(executionDateFor(template, periodKey), date) >= -RECURRING_MATCH_WINDOW_DAYS
}

type PeriodTransaction = {
  status: string
  categoryId?: string | null
  isManual: boolean
  date: Date
  amount?: Money
  description: string
  recurringMatchConfirmed?: boolean
}

export function recognizesLinkedCharge(
  tx: Pick<PeriodTransaction, "description" | "recurringMatchConfirmed">,
  template: RecurringTemplate
): boolean {
  return tx.recurringMatchConfirmed === true || matchesTemplateText(tx.description, template)
}

export function periodTransactionPaying<T extends PeriodTransaction>(
  template: RecurringTemplate,
  periodKey: string,
  tx: T | null
): T | null {
  if (!tx || tx.status !== "confirmed" || tx.isManual || tx.recurringMatchConfirmed) return tx
  return canPayPeriod(template, periodKey, tx.date) && matchesTemplateText(tx.description, template)
    ? tx
    : null
}

const civilDayLabel = (date: Date) =>
  date.toLocaleDateString("es-CL", { day: "numeric", month: "long", timeZone: "UTC" })


export interface RecurringTemplateRepository {
  listByUser(userId: string): Promise<RecurringTemplate[]>
  listActiveByUser(userId: string): Promise<RecurringTemplate[]>
  listAllActive(): Promise<RecurringTemplate[]>
  findById(id: string): Promise<RecurringTemplate | null>
  create(input: NewRecurringTemplate, source?: { id: string; periodKey: string }): Promise<RecurringTemplate>
  update(input: UpdateRecurringTemplate): Promise<RecurringTemplate>
  delete(id: string): Promise<void>
  dropCommittedOutsideValidity(template: RecurringTemplate): Promise<number>
  setCategory(templateId: string, categoryId: string): Promise<void>
  materializePeriod(
    template: RecurringTemplate,
    periodKey: string,
    date: Date
  ): Promise<{ transactionId: string; created: boolean }>
  findPeriodTransaction(
    templateId: string,
    periodKey: string
  ): Promise<(PeriodTransaction & { id: string }) | null>
  findPeriodTransactions?(
    userId: string,
    periods: { recurringTemplateId: string; periodKey: string }[]
  ): Promise<((PeriodTransaction & { id: string }) | null)[]>
  listOpenPeriods(
    templateId: string
  ): Promise<{ periodKey: string; isManual: boolean }[]>
  setPeriodPaid(
    templateId: string,
    periodKey: string,
    paid: boolean
  ): Promise<boolean>
  attachImportedMovement(
    transactionId: string,
    template: RecurringTemplate,
    periodKey: string,
    confirmation?: { movement: Transaction; today: Date }
  ): Promise<boolean>
}


export class InvalidRecurringTemplateError extends Error {
  constructor(message = "Plantilla recurrente inválida") {
    super(message)
    this.name = "InvalidRecurringTemplateError"
  }
}

export class InvalidRecurringUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvalidRecurringUrlError"
  }
}

export class RecurringCategoryRequiredError extends Error {
  constructor() {
    super(
      "Este movimiento es recurrente: elimina la recurrencia antes de dejarlo sin categoría"
    )
    this.name = "RecurringCategoryRequiredError"
  }
}

export class RecurringTemplateEndedError extends Error {
  constructor() {
    super(
      "La recurrente terminó: corre su fecha de fin antes de volver a activarla"
    )
    this.name = "RecurringTemplateEndedError"
  }
}

export class RecurringTemplateNotFoundError extends Error {
  constructor(id: string) {
    super(`Plantilla recurrente no encontrada: ${id}`)
    this.name = "RecurringTemplateNotFoundError"
  }
}

export class RecurringPeriodNotManualError extends Error {
  constructor() {
    super("Ese cobro lo confirmó el banco: no se puede deshacer a mano")
    this.name = "RecurringPeriodNotManualError"
  }
}

export class RecurringPeriodBankPaidError extends Error {
  constructor() {
    super("Este período ya tiene un cargo del banco")
    this.name = "RecurringPeriodBankPaidError"
  }
}
