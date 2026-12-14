import { daysOf, type PeriodRange } from "../../../shared/billing-cycle.ts"
import type { Transaction } from "../../domain/finance/finance.domain.ts"
import {
  PERIODICITIES,
  executionDateFor,
  periodIsWithinValidity,
  periodKeyFor,
  periodTransactionPaying,
  sameFrequency,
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
    if (!PERIODICITIES.includes(template.periodicity)) return []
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

// Un cambio de frecuencia cambia la clave (2027-01 → 2027). Si ya hay un pendiente
// de esa misma plantilla y fecha, representa el vencimiento, incluso antes del próximo cron.
export function withRecordedPending(
  periods: Awaited<ReturnType<typeof recurringPeriods>>,
  txs: Transaction[]
) {
  if (!periods.some(p => !p.periodTx)) return periods
  const assigned = new Set(periods.map(p => p.periodTx?.id))
  const byDate = new Map<string, Transaction>()
  for (const tx of txs) {
    if (tx.recurringTemplateId && tx.status === "pending" && !assigned.has(tx.id))
      byDate.set(`${tx.recurringTemplateId}:${tx.date.getTime()}`, tx)
  }
  return periods.map(period => {
    if (period.periodTx) return period
    const tx = byDate.get(`${period.template.id}:${period.executes.getTime()}`)
    if (tx?.periodKey && sameFrequency(tx.periodKey, period.template.periodicity)) return period
    return tx ? { ...period, periodTx: { ...tx, isManual: true } } : period
  })
}
