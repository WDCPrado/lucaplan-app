import type { CurrencyCode } from "../../domain/finance/money.ts"
import type { PushMessage } from "../../domain/notifications/push.domain.ts"
import { formatMoney } from "../../../../lib/finance-format.ts"

export const TITLE_MAX = 40
export const BODY_MAX = 90

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function message(
  title: string,
  body: string,
  url: string,
  tag: string
): PushMessage {
  return { title: clip(title, TITLE_MAX), body: clip(body, BODY_MAX), url, tag }
}

function money(value: number, currency: CurrencyCode): string {
  return formatMoney(Math.abs(value), currency)
}

function totals(items: { amount: number; currency: CurrencyCode }[]): string {
  const byCurrency = new Map<CurrencyCode, number>()
  for (const i of items)
    byCurrency.set(i.currency, (byCurrency.get(i.currency) ?? 0) + Math.abs(i.amount))
  return [...byCurrency].map(([c, v]) => formatMoney(v, c)).join(" y ")
}

export function welcomeMessage(): PushMessage {
  return message(
    "Notificaciones activadas",
    "Te avisaremos de movimientos nuevos, tu presupuesto y pagos por vencer.",
    "/dashboard",
    "welcome"
  )
}

export type NotifiableMovement = {
  description: string
  amount: number
  currency: CurrencyCode
  direction: "debit" | "credit"
  id?: string
  externalId?: string | null
  date?: Date
  category?: string | null
}

export function newMovementsMessage(
  movements: NotifiableMovement[]
): PushMessage | null {
  if (movements.length === 0) return null
  if (movements.length === 1) {
    const m = movements[0]
    const kind = m.direction === "debit" ? "Gasto" : "Abono"
    return message(
      `${kind} de ${money(m.amount, m.currency)}${m.category ? ` en ${m.category}` : ""}`,
      m.category || m.direction === "credit"
        ? `${m.description}.`
        : m.id
          ? `${clip(m.description, 40)}. Sin categoría: tócalo para clasificarlo.`
          : `${clip(m.description, 40)}. Sin categoría: revísalo en tus movimientos.`,
      m.id ? `/dashboard?tx=${m.id}` : "/movements",
      "movements"
    )
  }
  const debits = movements.filter((m) => m.direction === "debit")
  return message(
    `${movements.length} movimientos nuevos`,
    debits.length > 0 ? `Gastos por ${totals(debits)}.` : "Revisa tus movimientos.",
    "/movements",
    "movements"
  )
}

export function budgetAlertMessage(
  category: { id: string; name: string },
  usedBefore: number,
  usedAfter: number,
  limit: number,
  percents: number[],
  currency: CurrencyCode = "CLP"
): PushMessage | null {
  if (limit <= 0) return null
  const crossed = [...percents]
    .sort((a, b) => b - a)
    .find((p) => usedBefore < limit * (p / 100) && usedAfter >= limit * (p / 100))
  if (crossed === undefined) return null
  const real = Math.round((usedAfter / limit) * 100)
  const suffix =
    usedAfter > limit
      ? `: te pasaste (${real}%)`
      : usedAfter === limit
        ? ": presupuesto completo"
        : `: ${real}% del presupuesto`
  const spent = `Llevas ${money(usedAfter, currency)} de ${money(limit, currency)}`
  return message(
    `${clip(category.name, TITLE_MAX - suffix.length)}${suffix}`,
    usedAfter > limit
      ? `${spent}; te pasaste por ${money(usedAfter - limit, currency)}.`
      : usedAfter === limit
        ? `${spent}; no te queda margen este mes.`
        : `${spent}; te quedan ${money(limit - usedAfter, currency)} este mes.`,
    `/movements?categoryId=${encodeURIComponent(category.id)}`,
    `budget:${category.id}`
  )
}

export type DueItem = {
  description: string
  amount: number
  currency: CurrencyCode
  dueDate: Date
  kind: "installment" | "recurring"
}

function dueUrl(items: DueItem[]): string {
  return items.every((i) => i.kind === "installment")
    ? "/recurring#cuotas"
    : "/recurring"
}

const DAY_MS = 86_400_000
function daysUntil(dueDate: Date, now: Date): number {
  const utc = (d: Date) =>
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  return Math.round((utc(dueDate) - utc(now)) / DAY_MS)
}

export function dueSoonMessage(
  items: DueItem[],
  now: Date,
  windowDays = 2
): PushMessage | null {
  const due = items.filter((i) => {
    const d = daysUntil(i.dueDate, now)
    return d >= 0 && d <= windowDays
  })
  if (due.length === 0) return null
  if (due.length === 1) {
    const i = due[0]
    const d = daysUntil(i.dueDate, now)
    const when = d === 0 ? "hoy" : d === 1 ? "mañana" : `en ${d} días`
    return message(
      `Vence ${when}: ${i.description}`,
      i.kind === "installment"
        ? `Cuota de ${money(i.amount, i.currency)}. Toca para ver tus cuotas.`
        : `Pago de ${money(i.amount, i.currency)}. Toca para ver tus recurrentes.`,
      dueUrl(due),
      "due"
    )
  }
  const span =
    windowDays === 0
      ? "hoy"
      : windowDays === 1
        ? "hoy o mañana"
        : `en los próximos ${windowDays} días`
  return message(
    `${due.length} pagos vencen ${span}`,
    `Suman ${totals(due)}. Toca para verlos.`,
    dueUrl(due),
    "due"
  )
}
