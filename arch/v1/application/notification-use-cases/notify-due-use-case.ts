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

// «Ahora» como día civil de Chile a medianoche UTC, igual que las fechas de cuotas y períodos: a las
// 22:00 en Chile ya es mañana en UTC y la ventana (y el «hoy/mañana» del aviso) se corría un día.
const civilNow = (instant: Date) => new Date(`${todayKey(instant)}T00:00:00.000Z`)

/**
 * Pagos que vencen dentro de la ventana: cuotas de planes sin saldar y ejecuciones de plantillas
 * recurrentes vigentes que aún no se cobraron.
 *
 * La ventana puede cruzar de mes (lo típico: arriendo o suscripción que vence el día 1), así que
 * se miran los períodos de hoy y del último día de la ventana.
 */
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

  // Cuotas: `dueUnsettledItems` filtra por mes calendario; aquí la ventana manda, así que se
  // filtra por fecha directamente sobre los ítems no saldados.
  const plans = await deps.installments.listByUser(userId)
  for (const plan of plans) {
    if (plan.projected) continue // es una simulación, no una deuda por pagar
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

  // Recurrentes ya cobradas: el período exacto tiene su movimiento confirmed. Por período y no
  // por la fecha del movimiento: un cargo vinculado a mano puede tener fecha de otro mes.
  const templates = await deps.recurring.listActiveByUser(userId)

  for (const t of templates) {
    // Períodos que la ventana toca: el de hoy y el de su último día (pueden ser el mismo).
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

/** Recordatorio diario de vencimientos. Devuelve a cuántos dispositivos llegó (0 = nada que avisar). */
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
