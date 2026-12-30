import { todayKey } from "./today.ts"

export function historyMonths(anchor: Date, sinceMonth: string) {
  const [year, month] = todayKey(anchor).split("-").map(Number)
  const [firstYear, firstMonth] = sinceMonth.split("-").map(Number)
  return (year - firstYear) * 12 + month - firstMonth + 1
}

export function startOfMailDay(day: string) {
  const start = new Date(day)
  while (todayKey(start) < day) start.setUTCHours(start.getUTCHours() + 1)
  return start
}

export function historyBoundary(
  anchor: Date,
  offset: number,
  calendar: boolean
) {
  if (!offset) return anchor
  if (calendar) {
    const [year, month] = todayKey(anchor).split("-").map(Number)
    const start = new Date(Date.UTC(year, month - offset, 1))
    return startOfMailDay(start.toISOString().slice(0, 10))
  }
  const result = new Date(anchor)
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() - offset)
  const end = new Date(result)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  result.setUTCDate(Math.min(anchor.getUTCDate(), end.getUTCDate()))
  return result
}
