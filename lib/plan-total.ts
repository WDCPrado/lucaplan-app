import { monthName } from "./finance-format.ts"

export function planTotal(
  activeIncomeTotal: number,
  previousMonthDebt: number
): number {
  return Math.max(0, activeIncomeTotal - previousMonthDebt)
}

export function shouldSuggest(
  total: number,
  globalLimit: number | null,
  followsIncome: boolean
): boolean {
  return globalLimit !== null && total > 0 && !followsIncome
}

export function previousMonthLabel(year: number, month: number): string {
  const name = monthName(month === 1 ? 12 : month - 1).toLowerCase()
  return month === 1 ? `${name} de ${year - 1}` : name
}
