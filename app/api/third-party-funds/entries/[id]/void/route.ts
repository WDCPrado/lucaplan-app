import { financeDeps, withUser } from "@/arch/v1/presentation/finance/finance-http"
import { followIncome } from "@/arch/v1/application/finance-use-cases/follow-income"
import { voidThirdPartyEntry } from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"
import { voidThirdPartySchema } from "@/lib/schemas/third-party-fund"

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return withUser(req, async (userId) => {
    const { reason } = voidThirdPartySchema.parse(await req.json().catch(() => ({})))
    const { result } = await followIncome(financeDeps, userId,
      () => voidThirdPartyEntry(financeDeps, userId, { entryId: id, reason }), { allModes: true })
    return result
  })
}
