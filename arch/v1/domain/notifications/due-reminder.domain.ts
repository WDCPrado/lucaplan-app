
export const MIN_DUE_DAYS = 0
export const MAX_DUE_DAYS = 14
export const DEFAULT_DUE_DAYS = 2

export class InvalidDueDaysError extends Error {
  constructor() {
    super(`Los días deben estar entre ${MIN_DUE_DAYS} y ${MAX_DUE_DAYS}`)
    this.name = "InvalidDueDaysError"
  }
}

export interface DueReminderRepository {
  getDays(userId: string): Promise<number | null>
  setDays(userId: string, days: number): Promise<void>
}
