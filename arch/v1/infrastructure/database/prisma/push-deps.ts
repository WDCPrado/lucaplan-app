import {
  categoryRepository,
  transactionRepository,
} from "./finance.infrastructure.ts"
import { budgetAlertRepository } from "./budget-alert.infrastructure.ts"
import { dueReminderRepository } from "./due-reminder.infrastructure.ts"
import { installmentPlanRepository } from "./installment.infrastructure.ts"
import { recurringTemplateRepository } from "./recurring.infrastructure.ts"
import { reimbursementReadRepository } from "./reimbursement-read.infrastructure.ts"
import { pushSubscriptionRepository } from "./push.infrastructure.ts"
import { webpushSender } from "../../http/webpush/webpush.provider.ts"
import { prisma } from "./client.ts"
import { budgetPeriodRepository } from "./budget-period.infrastructure.ts"
import { currentBudgetPeriod, scopeBudgetPeriod } from "../../../application/finance-use-cases/budget-period-use-cases.ts"
import { inRange } from "../../../application/finance-use-cases/budget-formulas.ts"
import { todayKey } from "../../../../shared/today.ts"
import {
  notifyBudgetCrossing,
  notifyImportedMovements,
} from "../../../application/notification-use-cases/notify-imported-use-case.ts"
import { notifyDueSoon } from "../../../application/notification-use-cases/notify-due-use-case.ts"
import { getDueDays } from "../../../application/notification-use-cases/due-reminder-use-cases.ts"
import type { NotifiableMovement } from "../../../application/notification-use-cases/notification-rules.ts"
import type { Transaction } from "../../../domain/finance/finance.domain.ts"

export const pushDeps = {
  subscriptions: pushSubscriptionRepository,
  sender: webpushSender,
}

const notifyDeps = {
  ...pushDeps,
  transactions: transactionRepository,
  categories: categoryRepository,
  budgetAlerts: budgetAlertRepository,
  budgetPeriod: budgetPeriodRepository,
  reimbursements: reimbursementReadRepository,
}

export const budgetAlertDeps = { budgetAlerts: budgetAlertRepository }

export const dueReminderDeps = { dueReminder: dueReminderRepository }

export const notifyDueDeps = {
  ...pushDeps,
  recurring: recurringTemplateRepository,
  installments: installmentPlanRepository,
}

export async function runDueReminders(
  windowDays?: number
): Promise<{ users: number; sent: number }> {
  const subscribed = await prisma.pushSubscription.findMany({
    distinct: ["userId"],
    select: { userId: true },
  })
  const now = new Date()
  let sent = 0
  for (const { userId } of subscribed) {
    const days = windowDays ?? (await getDueDays(dueReminderDeps, userId))
    sent += await notifyDueSoon(notifyDueDeps, userId, now, days)
  }
  return { users: subscribed.length, sent }
}

export function notifyImportedForSync(
  userId: string,
  movements: NotifiableMovement[]
): Promise<void> {
  return notifyImportedMovements(notifyDeps, userId, movements)
}

export async function notifyBudgetForCategorized(
  userId: string,
  tx: Transaction
): Promise<void> {
  const scopedDeps = await scopeBudgetPeriod(notifyDeps, userId)
  const current = await currentBudgetPeriod(scopedDeps, userId, todayKey())
  if (!inRange(tx.date, current.range)) return
  return notifyBudgetCrossing(scopedDeps, userId, current, (t) => t.id === tx.id)
}
