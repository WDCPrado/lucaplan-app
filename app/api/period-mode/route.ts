import {
  withUser,
  financeDeps,
} from "@/arch/v1/presentation/finance/finance-http"
import { setBudgetPeriodMode } from "@/arch/v1/application/finance-use-cases/budget-period-use-cases"

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null)
  const mode = String(body?.mode ?? "")
  return withUser(req, async (userId) => ({
    mode: await setBudgetPeriodMode(financeDeps, userId, mode),
  }))
}
