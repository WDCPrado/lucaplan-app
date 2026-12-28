
export const DEFAULT_ALERT_PERCENTS = [80, 100]

export type BudgetAlert = {
  id: string
  percent: number
}

export const MIN_ALERT_PERCENT = 5
export const MAX_ALERT_PERCENT = 100

export class InvalidBudgetAlertError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvalidBudgetAlertError"
  }
}

export class DuplicateBudgetAlertError extends Error {
  constructor(percent: number) {
    super(`Ya existe una alerta al ${percent}%`)
    this.name = "DuplicateBudgetAlertError"
  }
}

export interface BudgetAlertRepository {
  list(userId: string): Promise<BudgetAlert[]>
  save(userId: string, input: { id?: string; percent: number }): Promise<BudgetAlert>
  delete(userId: string, id: string): Promise<void>
}
