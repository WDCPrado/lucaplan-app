import { formatCLP, monthName } from "./finance-format.ts"

type Period = { year: number; month: number }

export function isFuturePeriod(period: Period, current: Period): boolean {
  return period.year * 12 + period.month > current.year * 12 + current.month
}

export function periodStatus(period: Period, current: Period) {
  if (period.year === current.year && period.month === current.month) return "current"
  return isFuturePeriod(period, current) ? "future" : "closed"
}

export function closedPeriodLine(input: {
  period: Period
  current: Period
  globalLimit: number
  spent: number
}): string {
  const { period, current, globalLimit, spent } = input
  const name = `${monthName(period.month)} ${period.year}`
  if (isFuturePeriod(period, current)) return `${name} todavía no empieza`
  const free = globalLimit - spent
  return free < 0
    ? `${name} cerró ${formatCLP(-free)} por sobre el tope de gasto`
    : `${name} cerró con ${formatCLP(free)} sin gastar`
}
