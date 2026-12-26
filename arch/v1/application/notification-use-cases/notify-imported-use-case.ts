import type {
  CategoryRepository,
  Transaction,
  TransactionRepository,
} from "../../domain/finance/finance.domain.ts"
import type { BudgetAlertRepository } from "../../domain/notifications/budget-alert.domain.ts"
import { effectiveLimit } from "../finance-use-cases/budget-formulas.ts"
import {
  netBudgetTransactions,
  type ReimbursementLookup,
} from "../finance-use-cases/net-budget-transactions.ts"
import {
  budgetAlertMessage,
  newMovementsMessage,
  type NotifiableMovement,
} from "./notification-rules.ts"
import { sendPushToUser, type PushDeps } from "./push-use-cases.ts"
import {
  currentBudgetPeriod,
  getBudgetPeriod,
  scopeBudgetPeriod,
  type BudgetPeriodDeps,
} from "../finance-use-cases/budget-period-use-cases.ts"
import {
  periodRange,
  type PeriodRange,
} from "../../../shared/billing-cycle.ts"
import { todayKey } from "../../../shared/today.ts"

export type NotifyImportedDeps = PushDeps & BudgetPeriodDeps & ReimbursementLookup & {
  transactions: Pick<TransactionRepository, "listByUserPeriod">
  categories: Pick<CategoryRepository, "listByUser" | "listLimitsByUser">
  budgetAlerts: Pick<BudgetAlertRepository, "list">
}

/**
 * Gasto que cuenta para el presupuesto: mismo criterio que el resumen y el medidor de la UI —
 * SOLO con categoría. Un movimiento sin clasificar no gasta nada hasta que se clasifica (por eso
 * categorizarlo puede cruzar un umbral). Los reembolsos vinculados se descuentan aparte.
 */
function countsForBudget(t: Transaction): boolean {
  return (
    t.categoryId !== null &&
    t.direction === "debit" &&
    t.status === "confirmed" &&
    !t.isInternal
  )
}

/**
 * Evalúa el cruce de umbral en el presupuesto de CADA categoría tocada y notifica las que cruzan.
 * Los umbrales configurados son los mismos para todas; lo que cambia es el límite contra el que se
 * miden. `justEntered` marca los movimientos que ACABAN de entrar a su categoría (importados, o
 * recién categorizados): el gasto de "antes" se deriva excluyéndolos, así el cruce se detecta sin
 * guardar estado de "avisos ya enviados".
 *
 * Las categorías que no tocó ese cambio no se revisan: su gasto no se movió, no hay cruce posible.
 */
export async function notifyBudgetCrossing(
  deps: NotifyImportedDeps,
  userId: string,
  // Mes del presupuesto (clave de los límites) y su rango de fechas según el modo.
  period: { year: number; month: number; range: PeriodRange },
  justEntered: (t: Transaction) => boolean
): Promise<void> {
  deps = await scopeBudgetPeriod(deps, userId)
  const { year, month, range } = period
  // Umbrales configurables (Configuración → Alertas de presupuesto). Sin ninguno, no se alerta.
  const percents = (await deps.budgetAlerts.list(userId)).map((a) => a.percent)
  if (percents.length === 0) return

  const txs = await netBudgetTransactions(
    deps,
    userId,
    (await deps.transactions.listByUserPeriod(userId, range)).filter(countsForBudget)
  )
  const touched = new Set(
    txs.filter(justEntered).map((t) => t.categoryId as string)
  )
  if (touched.size === 0) return

  const [categories, limits] = await Promise.all([
    deps.categories.listByUser(userId),
    deps.categories.listLimitsByUser(userId, (await getBudgetPeriod(deps, userId)).mode),
  ])
  const sum = (list: Transaction[]) =>
    list.reduce((total, t) => total + t.amount.toMajor(), 0)

  for (const categoryId of touched) {
    const category = categories.find((c) => c.id === categoryId)
    if (!category || category.type !== "expense") continue
    const limit = effectiveLimit(limits, categoryId, year, month)
    if (limit.isZero) continue // sin límite no hay porcentaje que cruzar
    const own = txs.filter(
      (t) => t.categoryId === categoryId && t.amount.currency === limit.currency
    )
    const alert = budgetAlertMessage(
      category,
      sum(own.filter((t) => !justEntered(t))),
      sum(own),
      limit.toMajor(),
      percents,
      limit.currency
    )
    if (alert) await sendPushToUser(deps, userId, alert)
  }
}

/**
 * Datos del movimiento YA persistido que el aviso necesita: su id (para enlazar directo a su modal)
 * y el nombre de la categoría que le quedó. Se busca por el id del banco entre los movimientos del
 * mes CALENDARIO de su fecha, no en el ciclo en curso: un cargo del día del cierre que llega al día
 * siguiente es del ciclo anterior y ahí no se encontraría. Sin fecha se mira el mes de hoy.
 */
async function persisted(
  deps: NotifyImportedDeps,
  userId: string,
  today: string,
  movement: NotifiableMovement
): Promise<{ id?: string; category?: string }> {
  if (!movement.externalId) return {}
  const day = movement.date ? movement.date.toISOString().slice(0, 10) : today
  const txs = await deps.transactions.listByUserPeriod(
    userId,
    periodRange(Number(day.slice(0, 4)), Number(day.slice(5, 7)), "calendar", {})
  )
  const tx = txs.find((t) => t.externalId === movement.externalId)
  if (!tx) return {}
  if (!tx.categoryId) return { id: tx.id }
  const categories = await deps.categories.listByUser(userId)
  return {
    id: tx.id,
    category: categories.find((c) => c.id === tx.categoryId)?.name,
  }
}

/**
 * Avisa de los movimientos que ENTRARON SOLOS (correo del banco) y, si con ellos alguna categoría
 * cruza un umbral, de su presupuesto. Los movimientos manuales no notifican: el usuario acaba de
 * crearlos y ve el resultado en pantalla.
 *
 * Del lote solo pesan los que quedaron CON categoría (la IA corre antes de notificar); los que no,
 * alertarán cuando el usuario los clasifique.
 */
export async function notifyImportedMovements(
  deps: NotifyImportedDeps,
  userId: string,
  movements: NotifiableMovement[],
  now = new Date()
): Promise<void> {
  deps = await scopeBudgetPeriod(deps, userId)
  // Mes del presupuesto en curso según el modo (en modo tarjeta, el ciclo que contiene a hoy), con
  // el "hoy" del calendario del usuario, no el de UTC.
  const today = todayKey(now)
  const current = await currentBudgetPeriod(deps, userId, today)
  // Un solo movimiento se nombra: ahí valen la categoría que le puso la IA y el enlace directo a su
  // modal. Con varios el resumen no los lista, así que ni se consultan.
  const message = newMovementsMessage(
    movements.length === 1
      ? [
          {
            ...movements[0],
            ...(await persisted(deps, userId, today, movements[0])),
          },
        ]
      : movements
  )
  if (!message) return
  await sendPushToUser(deps, userId, message)

  const ids = new Set(
    movements.map((m) => m.externalId).filter((id) => id != null)
  )
  await notifyBudgetCrossing(
    deps,
    userId,
    current,
    (t) => t.externalId !== null && ids.has(t.externalId)
  )
}
