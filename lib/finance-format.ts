import {
  CURRENCY_DECIMALS,
  type CurrencyCode,
} from "../arch/v1/domain/finance/money.ts"

const groupFmt = (currency: CurrencyCode) =>
  new Intl.NumberFormat("es-CL", {
    minimumFractionDigits: CURRENCY_DECIMALS[currency],
    maximumFractionDigits: CURRENCY_DECIMALS[currency],
  })

export function groupByCurrency(value: number, currency: CurrencyCode): string {
  return groupFmt(currency).format(value)
}

const SYMBOL: Record<CurrencyCode, string> = { CLP: "$", USD: "US$" }

export function formatMoney(value: number, currency: CurrencyCode): string {
  const sign = value < 0 ? "-" : ""
  return `${sign}${SYMBOL[currency]}${groupByCurrency(Math.abs(value), currency)}`
}

export function formatCLP(n: number): string {
  return formatMoney(n, "CLP")
}

export function formatAmounts(amounts: { currency: CurrencyCode; amount: number }[]): string {
  return amounts.map((a) => formatMoney(a.amount, a.currency)).join(" y ") || formatCLP(0)
}

export function formatCompact(n: number, withSign = false): string {
  const sign = n < 0 ? "-" : withSign ? "+" : ""
  const abs = Math.abs(n)
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1000)}k`
  return `${sign}$${groupByCurrency(Math.round(abs), "CLP")}`
}

const MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
]

export function monthName(month: number): string {
  return MONTHS[month - 1] ?? ""
}

const dateHeaderFmt = new Intl.DateTimeFormat("es-CL", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
})

import { APP_TZ, todayKey } from "../arch/shared/today.ts"
export { APP_TZ, todayKey }

export function currentPeriod(now: Date = new Date()): {
  year: number
  month: number
  day: number
} {
  const [year, month, day] = todayKey(now).split("-").map(Number)
  return { year, month, day }
}

export function formatLongDate(iso: string): string {
  return dateHeaderFmt.format(new Date(iso))
}

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

export function fromYmd(s: string | undefined): Date | undefined {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined
  const [y, m, d] = s.split("-").map(Number)
  return new Date(y, m - 1, d)
}

const WEEKDAYS_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]

export function formatShortDateHeader(iso: string): string {
  const long = formatDateHeader(iso)
  if (long === "Hoy" || long === "Ayer") return long
  const d = new Date(iso)
  const mon = monthName(d.getUTCMonth() + 1).slice(0, 3).toLowerCase()
  return `${WEEKDAYS_SHORT[d.getUTCDay()]} ${d.getUTCDate()} ${mon}`
}

export function formatDateHeader(iso: string): string {
  const key = iso.slice(0, 10)
  const now = new Date()
  if (key === todayKey(now)) return "Hoy"
  if (key === todayKey(new Date(now.getTime() - 86_400_000))) return "Ayer"
  const s = dateHeaderFmt.format(new Date(iso))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function statusVar(status: string): string {
  if (status === "bueno") return "var(--success)"
  if (status === "moderado") return "var(--warning)"
  return "var(--destructive)"
}

export function quartileVar(percent: number): string {
  if (percent < 25) return "var(--success)"
  if (percent < 50) return "var(--primary)"
  if (percent < 75) return "var(--warning)"
  return "var(--destructive)"
}

export function usagePct(amount: number, limit: number): number | null {
  return limit > 0 ? (amount / limit) * 100 : null
}

export function usageBarPct(amount: number, limit: number): number {
  return Math.min(100, usagePct(amount, limit) ?? (amount > 0 ? 100 : 0))
}

export function categoryUsageLine(c: {
  type: string
  used: number
  limit: number
  status: string
  inPlan?: boolean
}): { text: string; color: string | null } | null {
  if (c.type !== "expense") return null
  if (c.limit > 0 || c.inPlan)
    return {
      text: `${formatCLP(c.used)} de ${formatCLP(c.limit)}`,
      color: statusVar(c.status),
    }
  return { text: `${formatCLP(c.used)} sin tope`, color: null }
}

export function movementTitle(description: string): string {
  const name = /^pago:\s*(\S.*)$/i.exec(description)?.[1]
  if (!name) return description
  return name
    .replace(
      /(^|\s)(\p{Ll}{3,})(?=\s|$)/gu,
      (_, gap: string, word: string) =>
        gap + word[0].toLocaleUpperCase("es") + word.slice(1)
    )
    .replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase("es"))
}
