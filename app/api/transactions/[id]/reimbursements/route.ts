import { withUser, financeDeps } from "@/arch/v1/presentation/finance/finance-http"
import { getReimbursementLinks } from "@/arch/v1/application/finance-use-cases/finance-read"
import { followIncome } from "@/arch/v1/application/finance-use-cases/follow-income"
import { linkReimbursement } from "@/arch/v1/infrastructure/database/prisma/reimbursement.infrastructure"
import { linkReimbursementSchema } from "@/lib/schemas/reimbursement"

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return withUser(req, (userId) => getReimbursementLinks(financeDeps, userId, id))
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return withUser(req, async (userId) => {
    const input = linkReimbursementSchema.parse(await req.json().catch(() => ({})))
    const { result } = await followIncome(financeDeps, userId,
      () => linkReimbursement(userId, { ...input, creditId: id }), { allModes: true })
    return { reimbursementId: result.reimbursementId, amount: result.amount }
  })
}
