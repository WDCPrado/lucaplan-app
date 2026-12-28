import {
  withUser,
  financeDeps,
  periodOf,
} from "@/arch/v1/presentation/finance/finance-http"
import { getCategoryDetail } from "@/arch/v1/application/finance-use-cases/finance-read"
import { deleteCategory } from "@/arch/v1/application/finance-use-cases/upsert-category-use-case"

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params
  return withUser(req, async (userId) => {
    const { year, month } = await periodOf(req, userId)
    return getCategoryDetail(financeDeps, userId, id, year, month)
  })
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params
  return withUser(req, async (userId) => {
    await deleteCategory(financeDeps, userId, id)
    return { ok: true }
  })
}
