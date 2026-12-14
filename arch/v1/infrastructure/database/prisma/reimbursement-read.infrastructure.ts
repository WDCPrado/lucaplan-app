import { prisma } from "./client.ts"
import type { ReimbursementRead, ReimbursementReadRepository } from "../../../domain/finance/reimbursement.domain.ts"

export const reimbursementReadRepository: ReimbursementReadRepository = {
  async listLinksForTransaction(userId, id) {
    const source = await prisma.transaction.findFirst({ where: { id, userId }, select: { id: true } })
    if (!source) return []
    const rows = await prisma.expenseReimbursement.findMany({
      where: { userId, OR: [{ expenseId: id }, { creditId: id }] },
      select: { id: true, expenseId: true, creditId: true, amount: true },
      orderBy: { createdAt: "asc" },
    })
    return rows.map(row => ({ ...row, amount: Number(row.amount) }))
  },

  async listForTransactions(userId: string, ids: string[]): Promise<ReimbursementRead[]> {
    if (ids.length === 0) return []
    const rows = await prisma.expenseReimbursement.findMany({
      where: { userId, OR: [{ expenseId: { in: ids } }, { creditId: { in: ids } }] },
      select: { expenseId: true, creditId: true, amount: true, budgetEffects: true },
    })
    return rows.map(row => ({ expenseId: row.expenseId, creditId: row.creditId, amount: Number(row.amount),
      effects: row.budgetEffects as ReimbursementRead["effects"] }))
  },
}
