import { financeDeps, withUser } from "@/arch/v1/presentation/finance/finance-http"
import { followIncome } from "@/arch/v1/application/finance-use-cases/follow-income"
import {
  classifyThirdPartyMovement,
  getMovementThirdParty,
} from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"
import { classifyThirdPartySchema } from "@/lib/schemas/third-party-fund"

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return withUser(req, (userId) => getMovementThirdParty(financeDeps, userId, id))
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return withUser(req, async (userId) => {
    const input = classifyThirdPartySchema.parse(await req.json().catch(() => ({})))
    const { result } = await followIncome(financeDeps, userId,
      () => classifyThirdPartyMovement(financeDeps, userId, { ...input, transactionId: id }, "app"), { allModes: true })
    return result
  })
}
