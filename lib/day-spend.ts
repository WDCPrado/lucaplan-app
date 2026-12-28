import type { TransactionDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { daysOf, type PeriodRange } from "../arch/shared/billing-cycle.ts"

export function dateOf(tx: Pick<TransactionDTO, "date">): string {
  return tx.date.slice(0, 10)
}

export function daysLeftIn(range: PeriodRange, today: string): number {
  if (today < range.start || today > range.end) return 0
  return daysOf({ start: today, end: range.end }).length
}

export function dailyAllowance(free: number, daysLeft: number): number {
  if (daysLeft <= 0 || free <= 0) return 0
  return Math.round(free / daysLeft)
}
