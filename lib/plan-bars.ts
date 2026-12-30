import type { CategoryDTO, InstallmentPlanDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { inPeriod, type PeriodRange } from "../arch/shared/billing-cycle.ts"

export function limitShares(value: number, committed: number, max: number) {
  const share = (n: number) =>
    max > 0 ? Math.max(0, Math.min(100, (n / max) * 100)) : n > 0 ? 100 : 0
  const spent = share(value)
  return { spent, committed: Math.min(share(committed), 100 - spent), over: value > Math.max(0, max) }
}

export function overflowShares(value: number, committed: number, max: number) {
  const cap = Math.max(0, max)
  const spent = Math.max(0, value)
  const total = spent + Math.max(0, committed)
  if (total <= cap) return null
  const share = (n: number) => (n / total) * 100
  const spentInside = Math.min(spent, cap)
  const inside = { spent: share(spentInside), committed: share(cap - spentInside) }
  return {
    inside,
    over: { spent: share(spent - spentInside), committed: share(total - spent - (cap - spentInside)) },
  }
}

export function categoryAmounts(
  category: Pick<CategoryDTO, "available" | "free" | "committed">,
  closed: boolean
) {
  return closed
    ? { free: category.available, reserved: 0 }
    : { free: category.free, reserved: category.committed }
}

export const isItemSettled = (item: Pick<InstallmentPlanDTO["items"][number], "status">) =>
  item.status === "paid" || item.status === "outside_app"

export function installmentsDue(
  plan: Pick<InstallmentPlanDTO, "projected"> & {
    items: Pick<InstallmentPlanDTO["items"][number], "status" | "dueDate">[]
  },
  range: PeriodRange
) {
  if (plan.projected) return 0
  return plan.items.filter(
    (item) => item.status === "overdue" || item.status === "billed" || (item.status === "upcoming" && inPeriod(item.dueDate, range))
  ).length
}
