import { daysOf, type PeriodRange } from "../../../shared/billing-cycle.ts"
import {
  executionDateFor,
  periodIsWithinValidity,
  periodKeyFor,
  periodTransactionPaying,
  type RecurringTemplateRepository,
} from "../../domain/finance/recurring.domain.ts"
import { inRange } from "./budget-formulas.ts"

/** El vencimiento debe caer en el rango. El pago puede estar en otro mes o ciclo. */
export async function recurringPeriods(
  repo: RecurringTemplateRepository | undefined,
  userId: string,
  range: PeriodRange,
  categoryId?: string
) {
  if (!repo) return []
  const templates = await repo.listActiveByUser(userId)
  const days = daysOf(range).map(day => new Date(`${day}T00:00:00Z`))
  const periods = templates.flatMap(template => {
    if (categoryId && template.categoryId !== categoryId) return []
    const keys = new Set(days.map(day => periodKeyFor(template, day)))
    return [...keys].flatMap(key => {
      const executes = executionDateFor(template, key)
      return inRange(executes, range) && periodIsWithinValidity(template, executes)
        ? [{ template, key, executes }]
        : []
    })
  })
  if (!periods.length) return []
  const transactions = repo.findPeriodTransactions
    ? await repo.findPeriodTransactions(userId, periods.map(({ template, key }) => ({
        recurringTemplateId: template.id, periodKey: key,
      })))
    : await Promise.all(periods.map(({ template, key }) => repo.findPeriodTransaction(template.id, key)))
  return periods.flatMap((period, i) => {
    const periodTx = periodTransactionPaying(period.template, period.key, transactions[i])
    // Si cambió el vencimiento, la reserva ya generada sigue en su ciclo original.
    if (periodTx?.status === "pending" && !inRange(periodTx.date, range)) return []
    return [{ ...period, periodTx }]
  })
}
