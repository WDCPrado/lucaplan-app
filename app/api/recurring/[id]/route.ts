import {
  withUser,
  financeDeps,
} from "@/arch/v1/presentation/finance/finance-http"
import {
  deleteRecurringTemplate,
  payRecurringPeriodWith,
  setRecurringActive,
  setRecurringPeriodPaid,
  updateRecurringTemplate,
} from "@/arch/v1/application/finance-use-cases/recurring-use-cases"
import { followIncome } from "@/arch/v1/application/finance-use-cases/follow-income"
import { todayKey } from "@/arch/shared/today"
import { recurringUrlSchema } from "@/lib/schemas/recurring-url"
import {
  InvalidRecurringUrlError,
  type Periodicity,
} from "@/arch/v1/domain/finance/recurring.domain"

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params
  const body = await req.json()
  if (Object.keys(body).length === 1 && typeof body.isActive === "boolean")
    return withUser(req, (userId) =>
      setRecurringActive(financeDeps, userId, { id, isActive: body.isActive })
    )
  if (Object.keys(body).length === 1 && typeof body.periodPaid === "boolean")
    return withUser(req, (userId) =>
      setRecurringPeriodPaid(financeDeps, userId, { id, paid: body.periodPaid })
    )
  if (
    typeof body.paidWithTransactionId === "string" &&
    Object.keys(body).every(k => k === "paidWithTransactionId" || k === "confirmDifferentDescription") &&
    (body.confirmDifferentDescription === undefined || typeof body.confirmDifferentDescription === "boolean")
  )
    return withUser(req, async (userId) =>
      (await followIncome(financeDeps, userId, () =>
        payRecurringPeriodWith(financeDeps, userId, {
          id, transactionId: body.paidWithTransactionId,
          confirmDifferentDescription: body.confirmDifferentDescription,
        }),
        { allModes: true }
      )).result
    )
  return withUser(req, (userId) => {
    const url = recurringUrlSchema.safeParse(body.url)
    if (!url.success) throw new InvalidRecurringUrlError(url.error.issues[0]?.message ?? "")
    return updateRecurringTemplate(financeDeps, userId, {
      id,
      accountId: String(body.accountId),
      categoryId: String(body.categoryId),
      label: String(body.label ?? ""),
      direction: body.direction === "credit" ? "credit" : "debit",
      baseAmount: Number(body.baseAmount),
      tolerancePct: Number(body.tolerancePct ?? 10),
      periodicity: (body.periodicity ?? "monthly") as Periodicity,
      dayOfMonth:
        body.dayOfMonth === null || body.dayOfMonth === undefined
          ? null
          : Number(body.dayOfMonth),
      startDate: new Date(body.startDate || `${todayKey()}T00:00:00.000Z`),
      endDate: body.endDate ? new Date(body.endDate) : null,
      isActive: body.isActive ?? true,
      url: body.url === undefined ? undefined : url.data,
    })
  })
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params
  return withUser(req, (userId) =>
    deleteRecurringTemplate(financeDeps, userId, id)
  )
}
