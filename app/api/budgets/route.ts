import { monthlyBudgetSchema } from "@/lib/finance-form-schemas"
import {
  withUser,
  financeForRequest,
  periodOf,
} from "@/arch/v1/presentation/finance/finance-http"
import { getBudgetView } from "@/arch/v1/application/finance-use-cases/finance-read"
import { setMonthlyBudgetFollowing } from "@/arch/v1/application/finance-use-cases/follow-income"

export async function GET(req: Request) {
  return withUser(req, async (userId) => {
      const scopedDeps = await financeForRequest(req, userId)
    const { year, month } = await periodOf(req, userId, scopedDeps)
    return getBudgetView(scopedDeps, userId, year, month)
  })
}

export async function POST(req: Request) {
  const body = await req.json()
  return withUser(req, async (userId) => {
      const scopedDeps = await financeForRequest(req, userId)
    const parsed = monthlyBudgetSchema.parse({
      year: Number(body.year),
      month: Number(body.month),
      globalLimit: Number(body.globalLimit),
    })
    return setMonthlyBudgetFollowing(scopedDeps, userId, { ...parsed, followIncome: body.followIncome === true })
  })
}
