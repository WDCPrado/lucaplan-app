import {
  withUser,
  financeDeps,
} from "@/arch/v1/presentation/finance/finance-http"
import { runFollowIncome } from "@/arch/v1/infrastructure/database/prisma/follow-income.infrastructure"
import { setCardClosing } from "@/arch/v1/application/finance-use-cases/budget-period-use-cases"

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null)
  const date = body?.date
  if (date !== null && typeof date !== "string")
    return Response.json(
      { error: "date debe ser YYYY-MM-DD o null" },
      { status: 400 }
    )
  return withUser(req, async (userId) => {
    const result = await setCardClosing(financeDeps, userId, Number(body?.year), Number(body?.month), date)
    await runFollowIncome(userId)
    return result
  })
}
