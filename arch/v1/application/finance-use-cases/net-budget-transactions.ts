import type { Transaction } from "../../domain/finance/finance.domain.ts"
import type { ReimbursementRead } from "../../domain/finance/reimbursement.domain.ts"
import { Money } from "../../domain/finance/money.ts"

export type ReimbursementLookup = {
  reimbursements?: { listForTransactions(userId: string, ids: string[]): Promise<ReimbursementRead[]> }
}

/** Proyección de solo lectura: cada vínculo reduce el gasto y la parte de ingreso del abono,
 * incluso si ocurren en períodos distintos. Los importes bancarios nunca se modifican. */
export async function netBudgetTransactions(deps: ReimbursementLookup, userId: string, txs: Transaction[]): Promise<Transaction[]> {
  const links = await deps.reimbursements?.listForTransactions(userId, txs.map(t => t.id)) ?? []
  const expenses = new Map<string, number>()
  const credits = new Map<string, number>()
  for (const link of links) {
    expenses.set(link.expenseId, (expenses.get(link.expenseId) ?? 0) + link.amount)
    credits.set(link.creditId, (credits.get(link.creditId) ?? 0) + link.amount)
  }
  return txs.map(t => {
    if (t.status !== "confirmed" || t.isInternal || t.amount.currency !== "CLP") return t
    const deduction = (t.direction === "debit" ? expenses : credits).get(t.id) ?? 0
    if (!deduction) return t
    const amount = Money.of(Math.max(0, t.amount.toMajor() - deduction), "CLP")
    // Un ingreso completamente compensado no sustituye una expectativa programada por cero.
    return { ...t, amount, ...(t.direction === "credit" && amount.isZero ? { creditKind: "reimbursement" as const } : {}) }
  })
}
