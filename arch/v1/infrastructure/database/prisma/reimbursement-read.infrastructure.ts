import { prisma } from "./client.ts"
import type { ReimbursementRead, ReimbursementReadRepository } from "../../../domain/finance/reimbursement.domain.ts"

export const reimbursementReadRepository: ReimbursementReadRepository = {
  async listLinksForTransaction(userId, id) {
    const source = await prisma.transaction.findFirst({ where: { id, userId }, select: { id: true } })
    if (!source) return []
    const rows = await prisma.expenseReimbursement.findMany({
      where: { userId, OR: [{ expenseId: id }, { creditId: id }] },
      select: { id: true, expenseId: true, creditId: true, amount: true, creditAmount: true, clpPerUsd: true, rateDate: true },
      orderBy: { createdAt: "asc" },
    })
    return rows.map(({ id, expenseId, creditId, amount, creditAmount, clpPerUsd, rateDate }) => ({
      id, expenseId, creditId, amount: Number(amount),
      ...(creditAmount && clpPerUsd && rateDate ? {
        creditAmount: Number(creditAmount),
        conversion: { clpPerUsd: Number(clpPerUsd), date: rateDate.toISOString().slice(0, 10) },
      } : {}),
    }))
  },

  async listForTransactions(userId: string, ids: string[]): Promise<ReimbursementRead[]> {
    if (ids.length === 0) return []
    const [rows, paidByThirdParties] = await Promise.all([
      prisma.expenseReimbursement.findMany({
        where: { userId, OR: [{ expenseId: { in: ids } }, { creditId: { in: ids } }] },
        select: { expenseId: true, creditId: true, amount: true, creditAmount: true, budgetEffects: true },
      }),
      prisma.thirdPartyEntry.findMany({
        where: { userId, kind: "spent", voidedAt: null, transactionId: { in: ids } },
        select: { transactionId: true, fundId: true, amount: true },
      }),
    ])
    const covered = paidByThirdParties.map(row => ({
      expenseId: row.transactionId!, creditId: row.fundId, amount: Number(row.amount), thirdParty: true as const,
    }))
    return [...covered, ...rows.map(row => ({ expenseId: row.expenseId, creditId: row.creditId, amount: Number(row.amount),
      ...(row.creditAmount ? { creditAmount: Number(row.creditAmount) } : {}),
      effects: row.budgetEffects as ReimbursementRead["effects"] }))]
  },
}
