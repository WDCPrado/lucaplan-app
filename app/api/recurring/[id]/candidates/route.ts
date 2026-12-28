import {
  withUser,
  financeDeps,
} from "@/arch/v1/presentation/finance/finance-http"
import { listRecurringCandidates } from "@/arch/v1/application/finance-use-cases/finance-read"

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params
  const sp = new URL(req.url).searchParams
  const days = sp.get("days")
  return withUser(req, (userId) =>
    listRecurringCandidates(financeDeps, userId, id, {
      days: days === null ? undefined : Number(days),
      query: sp.get("q")?.trim() || undefined,
    })
  )
}
