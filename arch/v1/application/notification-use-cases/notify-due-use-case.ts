import type { InstallmentPlanRepository } from "../../domain/finance/installment.domain.ts"
import { isSettled } from "../../domain/finance/installment.domain.ts"
import type { RecurringTemplateRepository } from "../../domain/finance/recurring.domain.ts"
import {
  executionDateFor,
  hasEnded,
  periodKeyFor,
  periodTransactionPaying,
} from "../../domain/finance/recurring.domain.ts"
import { todayKey } from "../../../shared/today.ts"
import { dueSoonMessage, type DueItem } from "./notification-rules.ts"
import { sendPushToUser, type PushDeps } from "./push-use-cases.ts"

export type NotifyDueDeps = PushDeps & {
  recurring: Pick<
    RecurringTemplateRepository,
    "listActiveByUser" | "findPeriodTransaction"
  >
  installments: Pick<InstallmentPlanRepository, "listByUser">
}

const DAY_MS = 86_400_000

const civilNow = (instant: Date) => new Date(`${todayKey(instant)}T00:00:00.000Z`)

export async function collectDueItems(
  deps: NotifyDueDeps,
  userId: string,
  instant: Date,
  windowDays: number
): Promise<DueItem[]> {
  const now = civilNow(instant)
  const end = new Date(now.getTime() + windowDays * DAY_MS)
  const inWindow = (d: Date) =>
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) >=
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) &&
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) <=
      Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate())

  const items: DueItem[] = []

  const plans = await deps.installments.listByUser(userId)
  for (const plan of plans) {
    if (plan.projected) continue
    for (const item of plan.items) {
      if (isSettled(item) || !inWindow(item.dueDate)) continue
      items.push({
        description: `${plan.description} (cuota ${item.index}/${plan.installmentsCount})`,
        amount: item.amount.toMajor(),
        currency: item.amount.currency,
        dueDate: item.dueDate,
        kind: "installment",
      })
    }
  }

  const templates = await deps.recurring.listActiveByUser(userId)

  for (const t of templates) {
    const keys = [periodKeyFor(t, now), periodKeyFor(t, end)]
    for (const key of [...new Set(keys)]) {
      const dueDate = executionDateFor(t, key)
      if (!inWindow(dueDate) || hasEnded(t, dueDate)) continue
      const periodTx = periodTransactionPaying(
        t,
        key,
        await deps.recurring.findPeriodTransaction(t.id, key)
      )
      if (periodTx?.status === "confirmed") continue
      items.push({
        description: t.description,
        amount: t.baseAmount.toMajor(),
        currency: t.baseAmount.currency,
        dueDate,
        kind: "recurring",
      })
    }
  }
  return items
}

export async function notifyDueSoon(
  deps: NotifyDueDeps,
  userId: string,
  now = new Date(),
  windowDays = 2
): Promise<number> {
  const items = await collectDueItems(deps, userId, now, windowDays)
  const message = dueSoonMessage(items, civilNow(now), windowDays)
  if (!message) return 0
  return sendPushToUser(deps, userId, message)
}
