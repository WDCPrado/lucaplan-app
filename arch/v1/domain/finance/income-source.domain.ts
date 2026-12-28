import { Money, type CurrencyCode } from "./money.ts"
import type { PeriodRange } from "../../../shared/billing-cycle.ts"

export function incomeProgress(expected: Money, received: Money, closed: boolean) {
  const missing = expected.subtract(received)
  const pending = missing.isPositive ? missing : Money.zero(expected.currency)
  const status = received.isPositive
    ? pending.isPositive ? "partial" : "received"
    : expected.isPositive ? "pending" : "none"
  return { pending, status, contribution: closed ? received : received.add(pending) } as const
}

export type IncomeSource = {
  id: string
  userId: string
  name: string
  categoryId: string
  currency: CurrencyCode
  amount: Money
  dayOfMonth: number
  startsOn: string
  endsOn: string | null
  amounts: { month: string; amount: Money }[]
}

export type NewIncomeSource = Omit<IncomeSource, "id" | "amounts">
export type IncomeSourcePatch = Partial<Omit<IncomeSource, "id" | "userId" | "amounts">>

export interface IncomeSourceRepository {
  listByUser(userId: string): Promise<IncomeSource[]>
  findById(id: string): Promise<IncomeSource | null>
  create(input: NewIncomeSource): Promise<IncomeSource>
  update(id: string, userId: string, patch: IncomeSourcePatch): Promise<IncomeSource>
  countLinked(id: string): Promise<number>
  delete(id: string, userId: string): Promise<void>
  setMonthAmount(id: string, userId: string, month: string, amount: Money | null): Promise<void>
  linkCredit(transactionId: string, userId: string, incomeSourceId: string | null): Promise<void>
}

export function occurrencesIn(
  source: Pick<IncomeSource, "dayOfMonth" | "startsOn" | "endsOn">,
  range: PeriodRange
): string[] {
  const out: string[] = []
  let [y, m] = range.start.split("-").map(Number)
  const [endY, endM] = range.end.split("-").map(Number)
  while (y < endY || (y === endY && m <= endM)) {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const day = `${y}-${String(m).padStart(2, "0")}-${String(Math.min(source.dayOfMonth, last)).padStart(2, "0")}`
    if (
      day >= range.start &&
      day <= range.end &&
      day >= source.startsOn &&
      (source.endsOn === null || day <= source.endsOn)
    )
      out.push(day)
    if (++m > 12) {
      m = 1
      y++
    }
  }
  return out
}

export function nearestOccurrence(
  source: Pick<IncomeSource, "dayOfMonth" | "startsOn" | "endsOn">,
  day: string,
  maxDays: number
): string | null {
  const shift = (n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
  const distance = (d: string) => Math.abs(Date.parse(d) - Date.parse(day))
  return (
    occurrencesIn(source, { start: shift(-maxDays), end: shift(maxDays) }).sort(
      (a, b) => distance(a) - distance(b) || a.localeCompare(b)
    )[0] ?? null
  )
}

export function expectedAt(source: Pick<IncomeSource, "amount" | "amounts">, day: string): Money {
  const month = day.slice(0, 7)
  return source.amounts.find((a) => a.month === month)?.amount ?? source.amount
}

export class IncomeSourceNotFoundError extends Error {
  constructor(id: string) {
    super(`Ingreso programado no encontrado: ${id}`)
    this.name = "IncomeSourceNotFoundError"
  }
}

export class InvalidIncomeSourceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvalidIncomeSourceError"
  }
}
