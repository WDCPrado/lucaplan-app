// Período del presupuesto: mes calendario (débito) o ciclo de facturación de la tarjeta, más los
// cierres corregidos a mano por mes. Preferencia de cada persona, como el ritmo y los umbrales, con
// un solo cierre por mes para todo su presupuesto.
import type {
  ClosingOverrides,
  PeriodMode,
} from "../../../shared/billing-cycle.ts"

export const PERIOD_MODES = ["calendar", "card_cycle"] as const

/** Solo se arrastra el gasto confirmado que los ingresos del período no cubrieron. */
export function closingDeficit(plan: {
  spent: number
  income: number
  reimbursementAdjustment?: number
}): number {
  return Math.max(0, plan.spent + (plan.reimbursementAdjustment ?? 0) - plan.income)
}

export class InvalidBudgetPeriodError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvalidBudgetPeriodError"
  }
}

export interface BudgetPeriodRepository {
  /** `mode: null` = nunca se configuró; el caso de uso resuelve el valor por defecto. */
  get(userId: string): Promise<{ mode: PeriodMode | null; overrides: ClosingOverrides; holidays?: string[] }>
  setMode(userId: string, mode: PeriodMode): Promise<void>
  /** Fija el cierre de (year, month); `null` borra la corrección y vuelve al estimado. */
  setClosing(userId: string, year: number, month: number, date: string | null): Promise<void>
}
