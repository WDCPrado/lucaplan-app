
export type PeriodMode = "calendar" | "card_cycle"

export type ClosingOverrides = Record<string, string>

export type PeriodRange = { start: string; end: string }

const key = (d: Date) => d.toISOString().slice(0, 10)
const monthKey = (year: number, month: number) =>
  `${year}-${String(month).padStart(2, "0")}`

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return key(d)
}

function prevMonth(year: number, month: number) {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 }
}

function nextMonth(year: number, month: number) {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 }
}

export function estimateClosing(year: number, month: number, holidays: readonly string[] = []): string {
  const d = new Date(Date.UTC(year, month, 0))
  for (let n = 0; ; d.setUTCDate(d.getUTCDate() - 1)) {
    const w = d.getUTCDay()
    if (w !== 0 && w !== 6 && !holidays.includes(key(d)) && ++n === 7) return key(d)
  }
}

export function closingOf(
  year: number,
  month: number,
  overrides: ClosingOverrides,
  holidays: readonly string[] = []
): { date: string; estimated: boolean } {
  const saved = overrides[monthKey(year, month)]
  return saved
    ? { date: saved, estimated: false }
    : { date: estimateClosing(year, month, holidays), estimated: true }
}

export function isValidClosing(year: number, month: number, date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const d = new Date(`${date}T00:00:00Z`)
  if (isNaN(d.getTime()) || key(d) !== date) return false
  return date.startsWith(`${monthKey(year, month)}-`)
}

export function periodRange(
  year: number,
  month: number,
  mode: PeriodMode,
  overrides: ClosingOverrides,
  holidays: readonly string[] = []
): PeriodRange {
  if (mode === "calendar") {
    return {
      start: `${monthKey(year, month)}-01`,
      end: key(new Date(Date.UTC(year, month, 0))),
    }
  }
  const p = prevMonth(year, month)
  return {
    start: addDays(closingOf(p.year, p.month, overrides, holidays).date, 1),
    end: closingOf(year, month, overrides, holidays).date,
  }
}

export function periodOfDay(
  day: string,
  mode: PeriodMode,
  overrides: ClosingOverrides,
  holidays: readonly string[] = []
): { year: number; month: number } {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  if (mode === "calendar" || day <= closingOf(year, month, overrides, holidays).date)
    return { year, month }
  return nextMonth(year, month)
}

export function inPeriod(iso: string, range: PeriodRange): boolean {
  const day = iso.slice(0, 10)
  return day >= range.start && day <= range.end
}

export function daysOf(range: PeriodRange): string[] {
  const out: string[] = []
  for (let d = range.start; d <= range.end; d = addDays(d, 1)) out.push(d)
  return out
}
