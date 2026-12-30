import { financeDeps, withUser } from "@/arch/v1/presentation/finance/finance-http"
import { getThirdPartyFund } from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return withUser(req, (userId) => getThirdPartyFund(financeDeps, userId, id))
}
