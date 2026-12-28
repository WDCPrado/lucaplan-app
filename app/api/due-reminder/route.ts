import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import {
  getDueDays,
  setDueDays,
} from "@/arch/v1/application/notification-use-cases/due-reminder-use-cases"
import { dueReminderDeps } from "@/arch/v1/infrastructure/database/prisma/push-deps"

export async function GET(req: Request) {
  return withUser(req, async (userId) => ({ days: await getDueDays(dueReminderDeps, userId) }))
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const days = Number(body?.days)
  if (!Number.isFinite(days))
    return Response.json({ error: "days debe ser un número" }, { status: 400 })
  return withUser(req, async (userId) => ({
    days: await setDueDays(dueReminderDeps, userId, days),
  }))
}
