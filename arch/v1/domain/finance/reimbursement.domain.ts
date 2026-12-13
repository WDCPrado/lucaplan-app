import type { PeriodMode } from "../../../shared/billing-cycle.ts"

export type ReimbursementEffect = {
  mode: PeriodMode
  year: number
  month: number
  categoryId: string
  treatment: "automatic" | "manual"
}

export type ReimbursementRead = {
  expenseId: string
  creditId: string
  amount: number
  effects?: ReimbursementEffect[]
}

export type ReimbursementLink = Omit<ReimbursementRead, "effects"> & { id: string }

export interface ReimbursementReadRepository {
  listForTransactions(userId: string, ids: string[]): Promise<ReimbursementRead[]>
  /** En orden de creación. Si el movimiento no es del usuario, devuelve una lista vacía. */
  listLinksForTransaction(userId: string, transactionId: string): Promise<ReimbursementLink[]>
}

/** Sin marca en este modo conserva el contrato histórico (gasto neto). */
export function usesGrossExpense(row: ReimbursementRead, mode: PeriodMode): boolean {
  return row.effects?.some(effect => effect.mode === mode) ?? false
}
