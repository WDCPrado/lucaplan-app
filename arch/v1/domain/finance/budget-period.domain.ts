import type {
  ClosingOverrides,
  PeriodMode,
} from "../../../shared/billing-cycle.ts"

export const PERIOD_MODES = ["calendar", "card_cycle"] as const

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
  get(userId: string): Promise<{ mode: PeriodMode | null; overrides: ClosingOverrides; holidays?: string[] }>
  setMode(userId: string, mode: PeriodMode): Promise<void>
  setClosing(userId: string, year: number, month: number, date: string | null): Promise<void>
}
