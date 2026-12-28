import {
  withUser,
  financeDeps,
} from "@/arch/v1/presentation/finance/finance-http"
import { categorizeTransaction } from "@/arch/v1/application/finance-use-cases/categorize-transaction-use-case"
import { notifyBudgetForCategorized } from "@/arch/v1/infrastructure/database/prisma/push-deps"

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params
  const body = await req.json()
  return withUser(req, async (userId) => {
    const {
      transaction: t,
      sameTextCount,
      previousCategoryId,
      learnedCategoryId,
    } = await categorizeTransaction(
      financeDeps,
      userId,
      id,
      body.categoryId ?? null
    )
    if (t.categoryId && t.categoryId !== previousCategoryId)
      await notifyBudgetForCategorized(userId, t).catch(() => {})
    return {
      id: t.id,
      categoryId: t.categoryId,
      sameTextCount,
      learnedCategoryId,
    }
  })
}
