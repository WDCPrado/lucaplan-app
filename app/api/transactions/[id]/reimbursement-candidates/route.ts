import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { listReimbursementCandidates } from "@/arch/v1/infrastructure/database/prisma/reimbursement.infrastructure"

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return withUser(req, (userId) => listReimbursementCandidates(userId, id))
}
