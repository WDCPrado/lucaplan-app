import {
  withUser,
  financeDeps,
} from "@/arch/v1/presentation/finance/finance-http"
import { createInstallmentPlan } from "@/arch/v1/application/finance-use-cases/installment-use-cases"
import { listInstallmentsView } from "@/arch/v1/application/finance-use-cases/finance-read"
import type { InstallmentKind } from "@/arch/v1/domain/finance/installment.domain"
import { getBudgetPeriod } from "@/arch/v1/application/finance-use-cases/budget-period-use-cases"
import { todayKey } from "@/arch/shared/today"

export async function GET(req: Request) {
  return withUser(req, (userId) => listInstallmentsView(financeDeps, userId))
}

export async function POST(req: Request) {
  const body = await req.json()
  return withUser(
    req,
    async (userId) => {
      const settings = await getBudgetPeriod(financeDeps, userId)
      return createInstallmentPlan({ ...financeDeps, cardClosingOverrides: settings.overrides, cardHolidays: settings.holidays }, userId, {
        kind: (body.kind === "loan" ? "loan" : "card") as InstallmentKind,
        accountId: String(body.accountId),
        categoryId: String(body.categoryId),
        description: String(body.description ?? ""),
        totalAmount: Number(body.totalAmount),
        installmentsCount: Number(body.installmentsCount),
        startIndex: body.startIndex ? Number(body.startIndex) : 1,
        startDate: new Date(body.startDate || `${todayKey()}T00:00:00.000Z`),
        dayOfMonth: Number(body.dayOfMonth),
        tolerancePct: Number(body.tolerancePct ?? 10),
        amounts: Array.isArray(body.amounts)
          ? body.amounts.map(Number)
          : undefined,
        paidIndexes: Array.isArray(body.paidIndexes)
          ? body.paidIndexes.map(Number)
          : undefined,
        sourceTransactionId: body.sourceTransactionId
          ? String(body.sourceTransactionId)
          : null,
      })
    },
    201
  )
}
