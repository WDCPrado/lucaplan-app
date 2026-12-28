import {
  DuplicateBudgetAlertError,
  InvalidBudgetAlertError,
  MAX_ALERT_PERCENT,
  MIN_ALERT_PERCENT,
  type BudgetAlert,
  type BudgetAlertRepository,
} from "../../domain/notifications/budget-alert.domain.ts"

export type BudgetAlertDeps = { budgetAlerts: BudgetAlertRepository }

export async function listBudgetAlerts(
  deps: BudgetAlertDeps,
  userId: string
): Promise<BudgetAlert[]> {
  const alerts = await deps.budgetAlerts.list(userId)
  return alerts.sort((a, b) => a.percent - b.percent)
}

export async function saveBudgetAlert(
  deps: BudgetAlertDeps,
  userId: string,
  input: { id?: string; percent: number }
): Promise<BudgetAlert> {
  const percent = Math.round(input.percent)
  if (
    !Number.isFinite(percent) ||
    percent < MIN_ALERT_PERCENT ||
    percent > MAX_ALERT_PERCENT
  )
    throw new InvalidBudgetAlertError(
      `El porcentaje debe estar entre ${MIN_ALERT_PERCENT} y ${MAX_ALERT_PERCENT}`
    )

  const existing = await deps.budgetAlerts.list(userId)
  if (existing.some((a) => a.percent === percent && a.id !== input.id))
    throw new DuplicateBudgetAlertError(percent)

  return deps.budgetAlerts.save(userId, { id: input.id, percent })
}

export async function deleteBudgetAlert(
  deps: BudgetAlertDeps,
  userId: string,
  id: string
): Promise<void> {
  await deps.budgetAlerts.delete(userId, id)
}
