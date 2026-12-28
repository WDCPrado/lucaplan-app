import type { InstallmentPlanDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

export function limitShares(value: number, committed: number, max: number) {
  const share = (n: number) =>
    max > 0 ? Math.max(0, Math.min(100, (n / max) * 100)) : n > 0 ? 100 : 0
  const spent = share(value)
  return { spent, committed: Math.min(share(committed), 100 - spent), over: value > Math.max(0, max) }
}

export function installmentsDue(
  plan: Pick<InstallmentPlanDTO, "projected"> & {
    items: Pick<InstallmentPlanDTO["items"][number], "status" | "dueDate">[]
  },
  period: { year: number; month: number }
) {
  if (plan.projected) return 0
  const month = `${period.year}-${String(period.month).padStart(2, "0")}`
  return plan.items.filter(
    (item) => item.status === "overdue" || (item.status === "upcoming" && item.dueDate.startsWith(month))
  ).length
}
