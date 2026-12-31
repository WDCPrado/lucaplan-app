import type {
  AccountDTO,
  BudgetViewDTO,
  CategoryDTO,
  InstallmentPlanDTO,
  LiquidityDTO,
  PaceDTO,
  TransactionDTO,
} from "../../../application/finance-use-cases/finance-read.ts"
import type { PaceFrequency } from "../../../domain/finance/pace.domain.ts"
import type { getPeriodPlan } from "../../../application/finance-use-cases/plan-period-use-case.ts"
import { pacePeriod } from "../../../application/finance-use-cases/budget-formulas.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import {
  daysOf,
  inPeriod,
  type PeriodRange,
} from "../../../../shared/billing-cycle.ts"
import { accountCharges, isCharge } from "../../../../../lib/account-charges.ts"
import { paceFigure } from "../../../../../lib/category-pace.ts"
import { cardBackground } from "../../../../../lib/bank-cards.ts"
import { dailyAllowance, daysLeftIn } from "../../../../../lib/day-spend.ts"
import {
  formatAmounts,
  formatCLP,
  formatMoney,
  monthName,
  movementTitle,
} from "../../../../../lib/finance-format.ts"
import { monthBars } from "../../../../../lib/month-bars.ts"
import {
  categoryAmounts,
  installmentsDue,
  isItemSettled,
  limitShares,
} from "../../../../../lib/plan-bars.ts"
import { spendingLevel } from "../../../../../lib/spending-colors.ts"
import type { ThirdPartyOverviewDTO } from "../../../application/finance-use-cases/third-party-fund-use-cases.ts"
import type { ChatBlock } from "../../../../../lib/schemas/plugin.ts"

type PeriodPlan = Awaited<ReturnType<typeof getPeriodPlan>>
type Amount = { currency: CurrencyCode; amount: number }
type Tone = "bad" | "good" | "wait"

export type ChatPeriod = {
  year: number
  month: number
  range: PeriodRange
  today: string
  paceFrequency: PaceFrequency
}
export type Segment = {
  share: number
  tone:
    | "spent"
    | "low"
    | "mid"
    | "high"
    | "committed"
    | "free"
    | "over"
    | "buy"
    | "accent"
}
export type Steps = { paid: number; due: number; total: number }
export type Column = {
  label: string
  value: string
  short?: string
  share: number
}
export type Fact = { label: string; value: string; tone?: Segment["tone"] }
export type PaceData = {
  enabled: boolean
  frequency: PaceFrequency
  current: (PaceDTO & { label: string | null }) | null
}
export type Row = {
  pace?: PaceData
  name: string
  detail?: string
  value: string
  tone?: Tone
  bar?: Segment[]
  steps?: Steps
  compare?: { before: number; now: number }
}
export type Piece = { block?: ChatBlock } & (
  | {
      kind: "hero"
      pace?: PaceData
      label: string
      amount: { value: number; currency: CurrencyCode; text: string }
      note?: string
      days?: {
        bars: { share: number; free: boolean; cut: boolean; tip: string }[]
        pace: number
        selected: number
        start: string
        end: string
      }
      bar?: Segment[]
      steps?: Steps
      columns?: Column[]
      facts: Fact[]
    }
  | {
      kind: "section"
      title: string
      note?: string
      legend?: [string, string]
      bar?: Segment[]
      rows: Row[]
      columns?: Column[]
      more?: string
      empty?: string
    }
  | {
      kind: "cards"
      title: string
      note?: string
      cards: {
        bank: string
        type: string
        background: string
        label: string
        value: string
        detail?: string
      }[]
      empty?: string
    }
)
export type ChatView = {
  title: string
  heading?: string
  subheading?: string
  custom?: true
  pieces: Piece[]
  notice?: string
}

export const noteMissingRate = (view: ChatView, missing: boolean): ChatView =>
  missing
    ? {
        ...view,
        notice: "Los gastos en dólares quedaron fuera: falta el tipo de cambio",
      }
    : view

const MAX_ROWS = 8
const MAX_PAYMENTS = 30
const MAX_MOVEMENTS = 6

const shortDay = (iso: string) =>
  `${Number(iso.slice(8, 10))} ${monthName(Number(iso.slice(5, 7)))
    .slice(0, 3)
    .toLowerCase()}`

function relativeDay(iso: string, today: string) {
  const days = Math.round(
    (Date.parse(iso.slice(0, 10)) - Date.parse(today)) / 86_400_000
  )
  return days === 0 ? "hoy" : days === 1 ? "mañana" : `el ${shortDay(iso)}`
}

const inMonth = ({ year, month, today }: ChatPeriod) =>
  `${monthName(month).toLowerCase()}${year === Number(today.slice(0, 4)) ? "" : ` de ${year}`}`

const statusOf = ({ range, today }: ChatPeriod) =>
  range.end < today ? "closed" : range.start > today ? "future" : "current"

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

const amountOf = (value: number, currency: CurrencyCode = "CLP") => ({
  value,
  currency,
  text: formatMoney(value, currency),
})

export function sumByCurrency(rows: Amount[]): Amount[] {
  return (["CLP", "USD"] as const)
    .map((currency) => ({
      currency,
      amount: rows
        .filter((r) => r.currency === currency)
        .reduce(
          (sum, r) => sum.add(Money.of(r.amount, currency)),
          Money.zero(currency)
        )
        .toMajor(),
    }))
    .filter((r) => r.amount !== 0)
}

function capped<T>(rows: T[], max = MAX_ROWS) {
  const hidden = rows.length - max
  return {
    rows: rows.slice(0, max),
    ...(hidden > 0 && { more: `Y ${hidden} más en Luca Plan` }),
  }
}

function limitBar(used: number, committed: number, limit: number): Segment[] {
  const shares = limitShares(used, committed, limit)
  return [
    { share: shares.spent, tone: spendingLevel(used, limit) },
    { share: shares.committed, tone: "committed" },
  ]
}

const atClose = <T extends CategoryDTO>(c: T, period: ChatPeriod): T => {
  const { free, reserved } = categoryAmounts(c, statusOf(period) === "closed")
  return { ...c, free, committed: reserved }
}

const isOver = (c: CategoryDTO) => c.inPlan && c.used > c.limit

const shownCategories = (budget: BudgetViewDTO) => {
  const expenses = budget.categories.filter((c) => c.type === "expense")
  const planned = expenses.filter((c) => c.inPlan)
  return (
    planned.length
      ? planned
      : expenses.filter((c) => c.used > 0 || c.committed > 0)
  ).sort((a, b) => Number(isOver(b)) - Number(isOver(a)) || b.used - a.used)
}

const overCategories = (budget: BudgetViewDTO) =>
  shownCategories(budget)
    .filter(isOver)
    .sort((a, b) => b.used - b.limit - (a.used - a.limit))

export const worstCategory = (budget: BudgetViewDTO): CategoryDTO | undefined =>
  overCategories(budget)[0]

export function paceData(
  category: CategoryDTO,
  frequency: PaceFrequency
): PaceData {
  const { paceEnabled: enabled, pace } = category
  return {
    enabled,
    frequency,
    current:
      enabled && pace
        ? { ...pace, label: paceFigure(category)?.label ?? null }
        : null,
  }
}

function paceText(category: CategoryDTO): string | undefined {
  const figure = category.paceEnabled ? paceFigure(category) : null
  if (!figure) return undefined
  return figure.left === null
    ? figure.label
    : `${figure.label}: ${formatCLP(Math.abs(figure.left))}`
}

const joined = (...parts: (string | false | undefined)[]) =>
  parts.filter(Boolean).join(" · ") || undefined

function categoryRow(c: CategoryDTO, frequency: PaceFrequency): Row {
  const pace = paceData(c, frequency)
  if (!c.inPlan)
    return {
      pace,
      name: c.name,
      value: formatCLP(c.used),
      detail: joined(
        c.committed > 0 && `${formatCLP(c.committed)} por pagar`,
        paceText(c)
      ),
    }
  const over = isOver(c)
  return {
    pace,
    name: c.name,
    value: over
      ? c.limit > 0
        ? `Te pasaste ${formatCLP(c.used - c.limit)}`
        : "Gasto sin tope"
      : c.free > 0
        ? `Quedan ${formatCLP(c.free)}`
        : c.free < 0
          ? `Te pasarías ${formatCLP(-c.free)}`
          : "Todo asignado",
    ...(over || c.free < 0 ? { tone: "bad" as const } : {}),
    detail: joined(
      `${formatCLP(c.used)} de ${formatCLP(c.limit)}`,
      c.committed > 0 && `${formatCLP(c.committed)} por pagar`,
      paceText(c)
    ),
    bar: limitBar(c.used, c.committed, c.limit),
  }
}

function categoriesSection(budget: BudgetViewDTO, period: ChatPeriod): Piece {
  const over = overCategories(budget).length
  return {
    block: "categorias",
    kind: "section",
    title: "Categorías",
    note: over ? `${over} sobre su tope` : undefined,
    empty: "Todavía no hay topes ni gastos en este período",
    ...capped(
      shownCategories(budget).map((c) =>
        categoryRow(atClose(c, period), period.paceFrequency)
      )
    ),
  }
}

export function pendingPayments(
  plan: PeriodPlan,
  installments: InstallmentPlanDTO[],
  period: ChatPeriod
) {
  const recurring = plan.recurring
    .filter((r) => r.direction === "debit")
    .map((r) => ({
      name: r.label,
      date: r.date,
      amount: r.amount,
      currency: r.currency,
      paid: r.status === "pagado",
      late: false,
      billed: false,
      earlier: false,
      detail: "",
    }))
  const items = installments.flatMap((p) =>
    p.items
      .filter(
        (i) =>
          inPeriod(i.dueDate, period.range) ||
          (statusOf(period) === "current" &&
            !isItemSettled(i) &&
            i.dueDate.slice(0, 10) < period.range.start &&
            !p.projected)
      )
      .filter(
        () =>
          !p.projected || plan.installments.some((row) => row.planId === p.id)
      )
      .map((i) => ({
        name: p.description,
        date: i.dueDate.slice(0, 10),
        amount: i.paidAmount ?? i.amount,
        currency: p.currency as CurrencyCode,
        paid: isItemSettled(i),
        late: i.status === "overdue",
        billed: i.status === "billed",
        earlier: i.dueDate.slice(0, 10) < period.range.start,
        detail: `Cuota ${i.index} de ${p.installmentsCount}${p.projected ? " · proyectada" : ""} · `,
      }))
  )
  return [...recurring, ...items].sort((a, b) => a.date.localeCompare(b.date))
}

type Payment = ReturnType<typeof pendingPayments>[number]

function paymentRow(p: Payment, today: string): Row {
  const day = relativeDay(p.date, today)
  const own = p.detail ? "a" : "o"
  const text = p.paid
    ? `pagad${own}`
    : p.late
      ? `atrasad${own}, vencía ${day}`
      : p.date < today
        ? p.billed
          ? `facturada ${day}, por pagar`
          : `pendiente, se esperaba ${day}`
        : `por pagar ${day}`
  const detail = `${p.detail}${text}`
  return {
    name: p.name,
    detail: detail.charAt(0).toUpperCase() + detail.slice(1),
    value: formatMoney(p.amount, p.currency),
    tone: p.paid ? "good" : p.late ? "bad" : "wait",
  }
}

function earlierSection(payments: Payment[], period: ChatPeriod): Piece[] {
  const earlier = payments.filter((p) => p.earlier)
  if (!earlier.length) return []
  return [
    {
      block: "atrasados",
      kind: "section",
      title: "De períodos anteriores",
      note: `Aparte, ${formatAmounts(sumByCurrency(earlier))} por confirmar`,
      ...capped(
        earlier.map((p) => paymentRow(p, period.today)),
        MAX_PAYMENTS
      ),
    },
  ]
}

function paymentsSection(
  all: Payment[],
  today: string,
  title: string,
  max = MAX_PAYMENTS
) {
  const payments = all.filter((p) => !p.earlier)
  const sorted = [...payments].sort(
    (a, b) => Number(a.paid) - Number(b.paid) || Number(b.late) - Number(a.late)
  )
  return {
    kind: "section" as const,
    title,
    note: payments.length
      ? `${payments.filter((p) => p.paid).length} de ${payments.length} pagados`
      : undefined,
    empty: "No hay pagos en este período",
    ...capped(
      sorted.map((p) => paymentRow(p, today)),
      max
    ),
  }
}

export function movementsSection(
  title: string,
  transactions: TransactionDTO[]
): Piece {
  const charges = transactions
    .filter(isCharge)
    .sort((a, b) => b.date.localeCompare(a.date))
  return {
    kind: "section",
    title,
    note: charges.length
      ? plural(charges.length, "movimiento", "movimientos")
      : undefined,
    empty: "Sin movimientos en este período",
    ...capped(
      charges.map((t) => ({
        name: movementTitle(t.description),
        detail: shortDay(t.date),
        value: formatMoney(t.amount, t.currency as CurrencyCode),
      })),
      MAX_MOVEMENTS
    ),
  }
}

function budgetFacts(budget: BudgetViewDTO, period: ChatPeriod): Fact[] {
  return [
    { label: "Gastado", value: formatCLP(budget.spent) },
    {
      label: statusOf(period) === "closed" ? "Por conciliar" : "Comprometido",
      value: formatCLP(budget.committed),
    },
    ...(budget.globalLimit !== null
      ? [{ label: "Tope", value: formatCLP(budget.globalLimit) }]
      : []),
  ]
}

export function monthHero(budget: BudgetViewDTO, period: ChatPeriod): Piece {
  const status = statusOf(period)
  const days = daysOf(period.range)
  const daysLeft =
    status === "future" ? days.length : daysLeftIn(period.range, period.today)
  const lastIndex =
    status === "closed" ? days.length - 1 : days.indexOf(period.today)
  const { spendable, globalPace } = budget
  const chart = monthBars({
    daily: globalPace.daily,
    budget: globalPace.budget,
    available: status === "closed" ? 0 : spendable.amount,
    lastIndex,
    daysLeft,
  })
  const share = (n: number) => Math.min(1, Math.max(0, n) / chart.top) * 100
  const figure = status === "closed" ? budget.spent : spendable.amount
  const label = {
    closed: `Gastaste en ${inMonth(period)}`,
    current:
      figure < 0
        ? `Te pasaste en ${inMonth(period)} por`
        : `Te queda para gastar en ${inMonth(period)}`,
    future:
      figure < 0
        ? `Te faltarían en ${inMonth(period)}`
        : `Tendrás para gastar en ${inMonth(period)}`,
  }[status]
  return {
    block: "disponible",
    kind: "hero",
    label,
    amount: amountOf(Math.abs(figure)),
    note:
      status !== "closed" && chart.allowance > 0
        ? `Son ${formatCLP(chart.allowance)} al día por ${plural(daysLeft, "día", "días")}`
        : status !== "closed" && figure < 0
          ? `Lo gastado y lo por pagar superan ${spendable.limitedBy === "plan" ? "la suma de tus topes" : "tus ingresos"}`
          : undefined,
    days: {
      bars: days.map((day, i) => ({
        share: share(chart.bars[i].amount),
        free: !chart.bars[i].spent,
        cut: chart.bars[i].amount > chart.top,
        tip: chart.bars[i].spent
          ? `${day === period.today ? "Hoy" : shortDay(day)}: ${
              chart.bars[i].amount
                ? `${formatCLP(chart.bars[i].amount)} en gastos del día a día`
                : "sin gastos del día a día"
            }`
          : `${shortDay(day)}: puedes gastar ${formatCLP(chart.allowance)}`,
      })),
      pace: share(chart.pace),
      selected: lastIndex,
      start: shortDay(period.range.start),
      end: shortDay(period.range.end),
    },
    facts: budgetFacts(budget, period),
  }
}

export function monthView(
  budget: BudgetViewDTO,
  payments: Payment[],
  period: ChatPeriod
): ChatView {
  return {
    title: `Cómo vas en ${inMonth(period)}`,
    pieces: [
      monthHero(budget, period),
      categoriesSection(budget, period),
      paymentsSection(payments, period.today, "Pagos del período", MAX_ROWS),
      ...earlierSection(payments, period),
    ],
  }
}

export function budgetView(
  budget: BudgetViewDTO,
  period: ChatPeriod
): ChatView {
  const { globalLimit, spent, committed, allocated } = budget
  const limit = globalLimit ?? allocated
  const closed = statusOf(period) === "closed"
  const reserved = closed ? 0 : committed
  const free = limit - spent - reserved
  const share = (n: number) =>
    limit > 0 ? Math.min(100, Math.max(0, (n / limit) * 100)) : 0
  const { spent: spentShare, committed: committedShare } = limitShares(
    spent,
    reserved,
    limit
  )
  return {
    title: `Presupuesto de ${inMonth(period)}`,
    pieces: [
      {
        block: "presupuesto",
        kind: "hero",
        label:
          globalLimit === null
            ? `Suma de los topes de ${inMonth(period)}, sin tope global`
            : `Tu presupuesto de ${inMonth(period)}`,
        amount: amountOf(limit),
        note:
          limit <= 0
            ? "Todavía no defines un tope"
            : free < 0
              ? `${closed ? "Gastaste" : "Lo gastado y lo comprometido suman"} ${formatCLP(-free)} más que el tope`
              : `Llevas gastado el ${Math.round((spent / limit) * 100)} %`,
        bar: [
          { share: spentShare, tone: "spent" },
          { share: committedShare, tone: "committed" },
          { share: share(free), tone: "free" },
        ],
        facts: [
          { label: "Gastado", value: formatCLP(spent), tone: "spent" },
          closed
            ? { label: "Por conciliar", value: formatCLP(committed) }
            : {
                label: "Comprometido",
                value: formatCLP(committed),
                tone: "committed",
              },
          ...(limit <= 0
            ? []
            : [
                free < 0
                  ? { label: "Sobre el tope", value: formatCLP(-free) }
                  : {
                      label: "Libre",
                      value: formatCLP(free),
                      tone: "free" as const,
                    },
              ]),
        ],
      },
      categoriesSection(budget, period),
    ],
  }
}

export function purchaseView(
  budget: BudgetViewDTO,
  purchase: number,
  period: ChatPeriod
): ChatView {
  const now = budget.spendable.amount
  const after = now - purchase
  const daysLeft = daysLeftIn(period.range, period.today)
  const covered = (Math.max(0, now) / purchase) * 100
  return {
    title: `Si gastas ${formatCLP(purchase)}`,
    pieces: [
      {
        block: "compra",
        kind: "hero",
        label:
          after < 0
            ? `Si gastas ${formatCLP(purchase)}, te pasas por`
            : `Si gastas ${formatCLP(purchase)}, te quedan`,
        amount: amountOf(Math.abs(after)),
        note:
          now < 0
            ? `Ya estabas pasado por ${formatCLP(-now)} antes de esta compra`
            : after < 0
              ? "No alcanza sin pasarte del presupuesto"
              : `Alcanza, con ${plural(daysLeft, "día", "días")} por delante`,
        bar:
          after < 0
            ? [
                { share: covered, tone: "buy" },
                { share: 100 - covered, tone: "over" },
              ]
            : [
                { share: (after / now) * 100, tone: "free" },
                { share: (purchase / now) * 100, tone: "buy" },
              ],
        facts: [
          {
            label: "Libre hoy",
            value: formatCLP(Math.max(0, now)),
            ...(now > 0 && after < 0 && { tone: "buy" as const }),
          },
          ...(after < 0
            ? [
                {
                  label: "Lo que falta",
                  value: formatCLP(purchase - Math.max(0, now)),
                  tone: "over" as const,
                },
              ]
            : [
                {
                  label: "La compra",
                  value: formatCLP(purchase),
                  tone: "buy" as const,
                },
              ]),
          ...(after >= 0
            ? [
                {
                  label: "Por día, antes",
                  value: formatCLP(dailyAllowance(now, daysLeft)),
                },
                {
                  label: "Por día, después",
                  value: formatCLP(dailyAllowance(after, daysLeft)),
                },
              ]
            : []),
        ],
      },
    ],
  }
}

export function weeksOf(
  { range }: Pick<ChatPeriod, "range">,
  cycleAligned = false
): PeriodRange[] {
  const weeks = daysOf(range).map((day) =>
    pacePeriod(day, "weekly", range, cycleAligned)
  )
  return weeks.filter((w, i) => i === 0 || w.start !== weeks[i - 1].start)
}

export const paceParts = (
  period: Pick<ChatPeriod, "range" | "paceFrequency">,
  cycleAligned: boolean
): PeriodRange[] =>
  ({
    daily: () => daysOf(period.range).map((day) => ({ start: day, end: day })),
    weekly: () => weeksOf(period, cycleAligned),
  })[period.paceFrequency]()

function paceNote(category: CategoryDTO): string | undefined {
  const text = paceText(category)
  const pace = category.pace
  return text && pace
    ? joined(
        text,
        pace.frequency === "weekly" &&
          `Reinicia el ${shortDay(pace.nextResetDate)}`
      )
    : undefined
}

type SpentPart = { range: PeriodRange; spent: number }

function weeklyChart(parts: SpentPart[], { today }: ChatPeriod) {
  return {
    columns: columnsOf(
      parts
        .filter(({ range, spent }) => range.start <= today || spent !== 0)
        .map(({ range, spent }) => ({
          label:
            range.start === range.end
              ? shortDay(range.start)
              : `${Number(range.start.slice(8))}–${Number(range.end.slice(8))}`,
          value: spent,
        }))
    ),
  }
}

function dailyChart(parts: SpentPart[], { range, today }: ChatPeriod) {
  const top = Math.max(1, ...parts.map((p) => p.spent))
  const last = parts.findIndex((p) => p.range.start === today)
  return {
    days: {
      bars: parts.map(({ range: { start }, spent }) => ({
        share: (Math.max(0, spent) / top) * 100,
        free: false,
        cut: false,
        tip: `${start === today ? "Hoy" : shortDay(start)}: ${spent ? `${formatCLP(spent)} gastados` : "sin gastos"}`,
      })),
      pace: 0,
      selected: last < 0 ? parts.length - 1 : last,
      start: shortDay(range.start),
      end: shortDay(range.end),
    },
  }
}

function shortMoney(value: number, currency: CurrencyCode) {
  if (currency === "USD") return `US$${Math.round(value)}`
  if (Math.abs(value) >= 1_000_000)
    return `$${(value / 1_000_000).toFixed(1).replace(".", ",")} M`
  return Math.abs(value) >= 1000
    ? `$${Math.round(value / 1000)} mil`
    : formatCLP(value)
}

function columnsOf(
  rows: { label: string; value: number }[],
  currency: CurrencyCode = "CLP"
): Column[] {
  const top = Math.max(1, ...rows.map((r) => r.value))
  return rows.map((r) => ({
    label: r.label,
    value: formatMoney(r.value, currency),
    short: shortMoney(r.value, currency),
    share: (Math.max(0, r.value) / top) * 100,
  }))
}

export function categoryView(
  category: CategoryDTO & { transactions: TransactionDTO[] },
  parts: SpentPart[],
  previous: { name: string; spent: number },
  period: ChatPeriod
): ChatView {
  const { name, limit, used, committed, free } = atClose(category, period)
  const status = statusOf(period)
  const over = used > limit
  const { paceEnabled } = category
  const [label, figure] =
    limit <= 0
      ? [`Gastaste en ${name}, sin tope`, used]
      : over
        ? [`Te pasaste en ${name}`, used - limit]
        : free < 0
          ? [`Con lo por pagar, te pasarías en ${name}`, -free]
          : [
              status === "closed"
                ? `Sobró en ${name}`
                : `${paceEnabled ? "Te queda" : "Disponible"} en ${name}`,
              free,
            ]
  return {
    title: `${name} en ${inMonth(period)}`,
    pieces: [
      {
        block: "categoria",
        pace: paceData(category, period.paceFrequency),
        kind: "hero",
        label,
        amount: amountOf(figure),
        note:
          limit > 0 && over
            ? `Es un ${Math.round(((used - limit) / limit) * 100)} % sobre el tope`
            : paceEnabled
              ? paceNote(category)
              : undefined,
        ...(limit > 0 && {
          bar: over
            ? ([
                { share: (limit / used) * 100, tone: "spent" },
                { share: ((used - limit) / used) * 100, tone: "over" },
              ] satisfies Segment[])
            : ([
                {
                  share: limitShares(used, committed, limit).spent,
                  tone: "spent",
                },
                {
                  share: limitShares(used, committed, limit).committed,
                  tone: "committed",
                },
              ] satisfies Segment[]),
        }),
        ...(paceEnabled &&
          { daily: dailyChart, weekly: weeklyChart }[period.paceFrequency](
            parts,
            period
          )),
        facts: [
          {
            label: "Gastado",
            value: formatCLP(used),
            ...(limit > 0 && { tone: "spent" as const }),
          },
          ...(limit > 0 && over
            ? [
                {
                  label: "Sobre el tope",
                  value: formatCLP(used - limit),
                  tone: "over" as const,
                },
              ]
            : []),
          ...(category.committed > 0
            ? [
                {
                  label: status === "closed" ? "Por conciliar" : "Por pagar",
                  value: formatCLP(category.committed),
                  ...(status !== "closed" &&
                    limit > 0 &&
                    !over && { tone: "committed" as const }),
                },
              ]
            : []),
          ...(limit > 0 ? [{ label: "Tope", value: formatCLP(limit) }] : []),
          { label: previous.name, value: formatCLP(previous.spent) },
        ],
      },
      movementsSection("Últimos movimientos", category.transactions),
    ],
  }
}

export function overspendView(
  budget: BudgetViewDTO,
  worst: (CategoryDTO & { transactions: TransactionDTO[] }) | null,
  period: ChatPeriod
): ChatView {
  const over = overCategories(budget)
  const month =
    budget.globalLimit === null
      ? undefined
      : budget.monthOverspend > 0
        ? `El mes completo lleva gastados ${formatCLP(budget.monthOverspend)} sobre el tope`
        : "Lo gastado en el mes sigue dentro del tope"
  return {
    title: `En cuánto te pasaste en ${inMonth(period)}`,
    pieces: [
      {
        block: "exceso",
        kind: "hero",
        label: over.length
          ? `Te pasaste en ${plural(over.length, "categoría", "categorías")} por`
          : `Ninguna categoría se pasó en ${inMonth(period)}`,
        amount: amountOf(budget.capsOverspend),
        facts: budgetFacts(budget, period),
      },
      {
        block: "sobre_tope",
        kind: "section",
        title: "Dónde",
        note: month,
        empty: "Todas van dentro de su tope",
        ...capped(over.map((c) => categoryRow(atClose(c, period), period.paceFrequency))),
      },
      ...(worst
        ? [movementsSection(`Movimientos de ${worst.name}`, worst.transactions)]
        : []),
    ],
  }
}

export const activePlans = (plans: InstallmentPlanDTO[]) =>
  plans.filter(
    (p) => !p.projected && p.completedAt === null && p.outstanding > 0
  )

function stepsOf(plan: InstallmentPlanDTO, period: ChatPeriod): Steps {
  const paid = plan.items.filter(isItemSettled).length
  const due = installmentsDue(
    {
      projected: plan.projected,
      items: plan.items.map((i) => ({ status: i.status, dueDate: i.dueDate })),
    },
    period.range
  )
  return { paid, due, total: plan.items.length }
}

const monthYear = (iso: string) =>
  `${monthName(Number(iso.slice(5, 7)))
    .slice(0, 3)
    .toLowerCase()} ${iso.slice(0, 4)}`

const lastDue = (plan: InstallmentPlanDTO) =>
  plan.items
    .map((i) => i.dueDate)
    .sort()
    .at(-1) ?? plan.startDate

export function installmentsView(
  plans: InstallmentPlanDTO[],
  period: ChatPeriod
): ChatView {
  const active = activePlans(plans)
  const pending = active.flatMap((p) =>
    p.items
      .filter((i) => !isItemSettled(i))
      .map((i) => ({
        month: i.dueDate.slice(0, 7),
        currency: p.currency as CurrencyCode,
        amount: i.amount,
      }))
  )
  const current = period.today.slice(0, 7)
  const charts = (["CLP", "USD"] as const).flatMap((currency): Piece[] => {
    const own = pending.filter((i) => i.currency === currency)
    const late = sumByCurrency(own.filter((i) => i.month < current))
    const months = [
      ...new Set(own.map((i) => i.month).filter((m) => m >= current)),
    ].sort()
    if (!months.length) return []
    return [
      {
        block: "cuotas_por_mes",
        kind: "section",
        title:
          currency === "CLP"
            ? "Lo que vence cada mes"
            : "Lo que vence cada mes, en dólares",
        note: late.length
          ? `Más ${formatAmounts(late)} de meses anteriores`
          : undefined,
        rows: [],
        columns: columnsOf(
          months.slice(0, MAX_ROWS).map((m) => ({
            label: monthYear(m).slice(0, 3),
            value:
              sumByCurrency(own.filter((i) => i.month === m))[0]?.amount ?? 0,
          })),
          currency
        ),
        ...(months.length > MAX_ROWS && {
          more: `Y ${months.length - MAX_ROWS} meses más`,
        }),
      },
    ]
  })
  return {
    title: "Tus cuotas",
    pieces: [
      {
        block: "cuotas",
        kind: "section",
        title: "Cuotas",
        note: active.length
          ? `Faltan ${formatAmounts(sumByCurrency(active.map((p) => ({ currency: p.currency as CurrencyCode, amount: p.outstanding }))))}`
          : undefined,
        empty: "No tienes cuotas por pagar",
        ...capped(
          active.map((p) => {
            const steps = stepsOf(p, period)
            return {
              name: p.description,
              detail: `${steps.paid} de ${steps.total} pagadas${steps.due ? ` · ${plural(steps.due, "por pagar ahora", "por pagar ahora")}` : ""} · hasta ${monthYear(lastDue(p))}`,
              value: formatMoney(p.outstanding, p.currency as CurrencyCode),
              steps,
            }
          })
        ),
      },
      ...charts,
    ],
  }
}

export function creditView(
  plan: InstallmentPlanDTO,
  period: ChatPeriod
): ChatView {
  const steps = stepsOf(plan, period)
  const next = plan.items.find((i) => !isItemSettled(i))
  const currency = plan.currency as CurrencyCode
  const outstanding = plan.projected
    ? (plan.projectedOutstanding ?? 0)
    : plan.outstanding
  const verb = {
    overdue: "está atrasada, vencía",
    billed: "ya se facturó",
    upcoming: "vence",
  }
  return {
    title: plan.description,
    pieces: [
      {
        block: "credito",
        kind: "hero",
        label: plan.projected
          ? `Proyectado en ${plan.description}`
          : outstanding > 0
            ? `Te falta pagar de ${plan.description}`
            : `Terminaste de pagar ${plan.description}`,
        amount: amountOf(outstanding, currency),
        note: plan.projected
          ? "Todavía no hay una compra confirmada, así que no es deuda"
          : next
            ? `La cuota ${next.index} de ${plan.installmentsCount} ${verb[next.status as keyof typeof verb] ?? "vence"} ${relativeDay(next.dueDate, period.today)}`
            : undefined,
        steps,
        facts: [
          {
            label: "Pagadas",
            value: `${steps.paid} de ${steps.total}`,
            tone: "spent",
          },
          ...(steps.due
            ? [
                {
                  label: "Por pagar ahora",
                  value: `${steps.due}`,
                  tone: "committed" as const,
                },
              ]
            : []),
          ...(next
            ? [
                {
                  label: "Próxima cuota",
                  value: formatMoney(next.amount, currency),
                },
              ]
            : []),
          { label: "Última cuota", value: monthYear(lastDue(plan)) },
        ],
      },
    ],
  }
}

export function recurringView(plan: PeriodPlan, period: ChatPeriod): ChatView {
  const payments = pendingPayments(plan, [], period)
  const sum = (rows: Payment[]) => sumByCurrency(rows)
  const pending = payments.filter((p) => !p.paid)
  const clp = (rows: Payment[]) =>
    sum(rows).find((a) => a.currency === "CLP")?.amount ?? 0
  const total = clp(payments)
  const section = paymentsSection(
    payments,
    period.today,
    `Recurrentes de ${inMonth(period)}`
  )
  return {
    title: `Recurrentes de ${inMonth(period)}`,
    pieces: [
      {
        ...section,
        block: "recurrentes",
        ...(total > 0 && {
          bar: [
            {
              share: (clp(payments.filter((p) => p.paid)) / total) * 100,
              tone: "low",
            },
            { share: (clp(pending) / total) * 100, tone: "committed" },
          ] satisfies Segment[],
        }),
        note: payments.length
          ? pending.length
            ? `Faltan ${formatAmounts(sum(pending))}`
            : "Todos pagados"
          : undefined,
        empty: "No tienes cobros recurrentes en este período",
      },
    ],
  }
}

export function pendingView(all: Payment[], period: ChatPeriod): ChatView {
  const payments = all.filter((p) => !p.earlier)
  const pending = payments.filter((p) => !p.paid)
  return {
    title: `Qué falta pagar en ${inMonth(period)}`,
    pieces: [
      {
        block: "pagos",
        ...paymentsSection(
          payments,
          period.today,
          `Pagos de ${inMonth(period)}`
        ),
        note: pending.length
          ? `Faltan ${formatAmounts(sumByCurrency(pending))}`
          : payments.length
            ? "Todo pagado"
            : undefined,
      },
      ...earlierSection(all, period),
    ],
  }
}

const ACCOUNT_TYPE: Record<string, string> = {
  checking: "Débito",
  savings: "Ahorro",
  credit_card: "Crédito",
  credit_line: "Línea",
  wallet: "Billetera",
  investment: "Inversión",
}
const HEX = /^#[a-f0-9]{6}$/i

export function accountLabel(account: AccountDTO) {
  const digits = account.cardLast4?.slice(-4)
  return `${account.bankName || account.name} ${ACCOUNT_TYPE[account.accountType] ?? account.accountType}${digits ? ` ··${digits}` : ""}`
}

function accountFigures(account: AccountDTO) {
  const buckets = account.buckets ?? []
  const find = (kind: string) => buckets.find((b) => b.kind === kind)
  const credit = find("credit_national") ?? find("credit_international")
  const cash = find("cash")
  const overdraft = find("overdraft")
  if (account.accountType === "credit_card" && credit)
    return {
      credit,
      other: [find("credit_national"), find("credit_international")].find(
        (b) => b && b !== credit
      ),
    }
  return {
    cash: {
      amount: account.thirdParty
        ? account.thirdParty.inBank - account.thirdParty.hiddenOverdraft
        : cash?.available ?? account.balance,
      currency: (cash?.currency ?? account.currency) as CurrencyCode,
    },
    overdraft: overdraft && overdraft.limit > 0 ? overdraft : undefined,
  }
}

export function accountView(
  account: AccountDTO,
  transactions: TransactionDTO[],
  period: ChatPeriod
): ChatView {
  const { credit, other, cash, overdraft } = accountFigures(account)
  const label = accountLabel(account)
  const money = (amount: number, currency: string) =>
    formatMoney(amount, currency as CurrencyCode)
  const charges = accountCharges(transactions, account.id)
  const hero: Piece = credit
    ? {
        block: "cuenta",
        kind: "hero",
        label: `Cupo disponible en ${label}`,
        amount: amountOf(credit.available, credit.currency as CurrencyCode),
        note: "Es crédito, no dinero en tu cuenta",
        ...(credit.limit > 0 && {
          bar: [
            {
              share: Math.min(
                100,
                Math.max(0, (credit.used / credit.limit) * 100)
              ),
              tone: "spent",
            },
          ],
        }),
        facts: [
          { label: "Usado", value: money(credit.used, credit.currency) },
          { label: "Cupo total", value: money(credit.limit, credit.currency) },
          ...(other
            ? [
                {
                  label: "Cupo internacional",
                  value: money(other.available, other.currency),
                },
              ]
            : []),
        ],
      }
    : {
        block: "cuenta",
        kind: "hero",
        label: `Saldo en ${label}`,
        amount: amountOf(cash!.amount, cash!.currency),
        facts: [
          ...(account.thirdParty
            ? [
                { label: "De terceros", value: money(account.thirdParty.reserved, cash!.currency) },
                { label: "Registrado a mano, por confirmar", value: money(account.thirdParty.unreflected, cash!.currency) },
              ]
            : []),
          ...(overdraft
          ? [
              {
                label: "Sobregiro usado",
                value: money(overdraft.used, overdraft.currency),
              },
              {
                label: "Línea total",
                value: money(overdraft.limit, overdraft.currency),
              },
            ]
          : []),
        ],
      }
  return {
    title: label,
    pieces: [
      hero,
      {
        block: "uso_cuenta",
        kind: "section",
        title: `En qué la usaste en ${inMonth(period)}`,
        note: charges.total > 0 ? formatCLP(charges.total) : undefined,
        empty: "Sin gastos en este período",
        ...capped(
          charges.groups.map((g) => ({
            name: g.name,
            value: formatCLP(g.amount),
            bar: [
              {
                share: charges.total > 0 ? (g.amount / charges.total) * 100 : 0,
                tone: "accent" as const,
              },
            ],
          }))
        ),
        ...(charges.unconverted > 0 && {
          more: `${plural(charges.unconverted, "gasto en dólares queda", "gastos en dólares quedan")} fuera por falta de tipo de cambio`,
        }),
      },
    ],
  }
}

export function accountsView(
  accounts: AccountDTO[],
  liquidity: LiquidityDTO
): ChatView {
  return {
    title: "Tus cuentas",
    pieces: [
      {
        block: "cuentas",
        kind: "cards",
        title: "Cuentas",
        note: `Saldo neto ${formatCLP(liquidity.netPosition)}, sin contar tarjetas${liquidity.thirdPartyFunds > 0 ? ` ni ${formatCLP(liquidity.thirdPartyFunds)} de terceros` : ""}`,
        empty: "Todavía no tienes cuentas en Luca Plan",
        cards: accounts.map((a) => {
          const { credit, other, cash, overdraft } = accountFigures(a)
          const base = {
            bank: a.bankName || a.name,
            type: accountLabel(a).slice((a.bankName || a.name).length + 1),
            background:
              a.color && HEX.test(a.color)
                ? `linear-gradient(120deg, #08132a99, #08132acc), ${a.color}`
                : cardBackground(a.bankName, a.accountType),
          }
          if (credit)
            return {
              ...base,
              label: "Cupo disponible",
              value: formatMoney(
                credit.available,
                credit.currency as CurrencyCode
              ),
              detail: `Usado ${formatMoney(credit.used, credit.currency as CurrencyCode)} de ${formatMoney(credit.limit, credit.currency as CurrencyCode)}${other ? `. Internacional: ${formatMoney(other.available, other.currency as CurrencyCode)}` : ""}`,
            }
          return {
            ...base,
            label: "Saldo",
            value: formatMoney(cash!.amount, cash!.currency),
            ...(overdraft &&
              overdraft.used > 0 && {
                detail: `Sobregiro usado ${formatMoney(overdraft.used, overdraft.currency as CurrencyCode)}`,
              }),
          }
        }),
      },
    ],
  }
}

export function incomeView(plan: PeriodPlan, period: ChatPeriod): ChatView {
  const totals = plan.byCurrency.filter(
    (c) => c.income.expected > 0 || c.income.done > 0
  )
  const amounts = (key: "done" | "pending") =>
    totals
      .map((c) => ({ currency: c.currency, amount: c.income[key] }))
      .filter((a) => a.amount > 0)
  const pending = amounts("pending")
  const clp = totals.find((c) => c.currency === "CLP")?.income
  const share =
    clp && clp.done + clp.pending > 0
      ? (clp.done / (clp.done + clp.pending)) * 100
      : 0
  return {
    title: `Ingresos de ${inMonth(period)}`,
    pieces: [
      {
        block: "ingresos",
        kind: "section",
        title: `Ingresos de ${inMonth(period)}`,
        note: totals.length
          ? `Recibido ${formatAmounts(amounts("done"))}${pending.length ? ` · faltan ${formatAmounts(pending)}` : ""}`
          : undefined,
        ...(clp && { bar: [{ share, tone: "low" }] }),
        empty: "No hay ingresos en este período",
        ...capped(
          [...plan.incomes]
            .sort(
              (a, b) =>
                a.status.localeCompare(b.status) || b.date.localeCompare(a.date)
            )
            .map(
              (i): Row => ({
                name:
                  i.status === "registrado"
                    ? movementTitle(i.description)
                    : i.description,
                detail:
                  i.status === "registrado"
                    ? `Recibido el ${shortDay(i.date)}`
                    : i.date < period.today
                      ? `No ha llegado, se esperaba el ${shortDay(i.date)}`
                      : `Se espera ${relativeDay(i.date, period.today)}`,
                value: formatMoney(i.amount, i.currency),
                tone:
                  i.status === "registrado"
                    ? "good"
                    : i.date < period.today
                      ? "bad"
                      : "wait",
              })
            )
        ),
      },
    ],
  }
}

export type SpendComparison = {
  names: Record<string, string>
  now: { total: number; byCategory: Record<string, number> }
  before: { total: number; byCategory: Record<string, number> }
}

export function comparedCategories({ names, now, before }: SpendComparison) {
  const ids = [
    ...new Set([
      ...Object.keys(now.byCategory),
      ...Object.keys(before.byCategory),
    ]),
  ]
  const rows = ids
    .filter((id) => names[id])
    .map((id) => ({
      id: id as string | null,
      name: names[id],
      now: now.byCategory[id] ?? 0,
      before: before.byCategory[id] ?? 0,
    }))
  const rest = (part: "now" | "before", total: number) =>
    total - rows.reduce((sum, r) => sum + r[part], 0)
  return [
    ...rows,
    {
      id: null,
      name: "Sin categoría",
      now: rest("now", now.total),
      before: rest("before", before.total),
    },
  ]
    .filter((r) => r.now !== 0 || r.before !== 0)
    .sort((a, b) => b.now - b.before - (a.now - a.before))
}

export function compareView(
  data: SpendComparison,
  risen: { name: string; transactions: TransactionDTO[] } | null,
  previousName: string,
  period: ChatPeriod
): ChatView {
  const rows = comparedCategories(data)
  const top = Math.max(1, ...rows.flatMap((r) => [r.now, r.before]))
  const diff = data.now.total - data.before.total
  const signed = (n: number) =>
    n === 0 ? "Igual" : `${n > 0 ? "+" : ""}${formatCLP(n)}`
  const until = statusOf(period) === "current" ? ", a la misma altura" : ""
  return {
    title: `${monthName(period.month)} contra ${previousName}`,
    pieces: [
      {
        block: "comparar",
        kind: "section",
        title: `Contra ${previousName}`,
        note: `${diff === 0 ? "Lo mismo" : `${formatCLP(Math.abs(diff))} ${diff > 0 ? "más" : "menos"}`}${until}`,
        legend: [
          `${previousName.charAt(0).toUpperCase()}${previousName.slice(1)}`,
          monthName(period.month),
        ],
        empty: "Sin gastos para comparar",
        ...capped(
          rows.map((r) => ({
            name: r.name,
            value: signed(r.now - r.before),
            tone:
              r.now > r.before
                ? ("bad" as const)
                : r.now < r.before
                  ? ("good" as const)
                  : undefined,
            compare: {
              before: (Math.max(0, r.before) / top) * 100,
              now: (Math.max(0, r.now) / top) * 100,
            },
            detail: `${formatCLP(r.before)} antes, ${formatCLP(r.now)} ahora`,
          }))
        ),
      },
      ...(risen
        ? [
            {
              ...movementsSection(
                `Lo que más subió: ${risen.name}`,
                risen.transactions
              ),
              block: "mayor_alza" as const,
            },
          ]
        : []),
    ],
  }
}

export function thirdPartyView({ accounts }: ThirdPartyOverviewDTO): ChatView {
  const uncovered = accounts.filter(
    (a) => !a.disconnected && a.reserved > 0 && a.shortfall > 0
  )
  const totals = (
    key: "reserved" | "shortfall",
    rows: ThirdPartyOverviewDTO["accounts"]
  ) =>
    formatAmounts(
      sumByCurrency(
        rows.map((a) => ({
          currency: a.currency as CurrencyCode,
          amount: a[key],
        }))
      )
    )
  const funds = accounts.flatMap((a) =>
    a.funds
      .filter((f) => f.outstanding > 0)
      .map((f) => ({
        name: f.party,
        detail: `${f.purpose} · ${a.bankName || a.name}${a.disconnected ? " · Cuenta desconectada, el saldo puede ser antiguo" : ""}`,
        value: formatMoney(f.outstanding, f.currency as CurrencyCode),
      }))
  )
  return {
    title: "Fondos de terceros",
    pieces: [
      {
        block: "terceros",
        kind: "section",
        title: "Plata de terceros",
        note: funds.length ? `Apartado ${totals("reserved", accounts)}` : undefined,
        empty: "No tienes plata de terceros apartada",
        ...capped(funds),
        ...(uncovered.length > 0 && {
          more: `Faltan ${totals("shortfall", uncovered)} en el banco para cubrirla${funds.length > MAX_ROWS ? `. Y ${funds.length - MAX_ROWS} más en Luca Plan` : ""}`,
        }),
      },
    ],
  }
}

const NOTHING: Partial<Record<ChatBlock, [title: string, empty: string]>> = {
  atrasados: ["De períodos anteriores", "Nada pendiente de antes"],
  cuotas_por_mes: ["Lo que vence cada mes", "No hay cuotas por vencer en los próximos meses"],
  mayor_alza: ["Lo que más subió", "Ninguna categoría encabeza el alza"],
}

function standalone(piece: Piece, view: ChatView): Piece {
  if (piece.kind !== "section") return piece
  if (piece.block === "sobre_tope") return { ...piece, title: "Sobre su tope" }
  if (piece.block === "uso_cuenta")
    return { ...piece, title: `En qué usaste ${view.title}` }
  if (piece.block === "atrasados")
    return { ...piece, note: piece.note?.replace("Aparte, ", "") }
  return piece
}

export function composeView(
  title: string | undefined,
  parts: { block: ChatBlock; view: ChatView }[],
  period: ChatPeriod
): ChatView {
  const otherPeriod =
    statusOf(period) === "current"
      ? undefined
      : `${monthName(period.month)} de ${period.year}`
  const heading = title ?? otherPeriod
  const notice = parts.find((p) => p.view.notice)?.view.notice
  return {
    title: heading ?? "Tu pantalla de Luca Plan",
    ...(heading && { heading }),
    ...(title && otherPeriod && { subheading: otherPeriod }),
    custom: true,
    pieces: parts.flatMap(({ block, view }): Piece[] => {
      const found = view.pieces.filter((p) => p.block === block)
      if (!found.length) {
        const [title, empty] = NOTHING[block] ?? [view.title, "Sin datos"]
        return [{ block, kind: "section", title, empty, rows: [] }]
      }
      return found.map((p) => standalone(p, view))
    }),
    ...(notice && { notice }),
  }
}

export function chatViewText(view: ChatView): string {
  const line = (r: Row) =>
    `- ${r.name}: ${r.value}${r.detail ? ` (${r.detail})` : ""}`
  return view.pieces
    .map((p) => {
      if (p.kind === "hero")
        return [
          `${p.label}: ${p.amount.text}`,
          p.note,
          p.facts.map((f) => `${f.label} ${f.value}`).join(" · "),
          p.columns?.map((c) => `${c.label}: ${c.value}`).join(" · "),
        ]
          .filter(Boolean)
          .join("\n")
      const rows =
        p.kind === "cards"
          ? p.cards.map(
              (c) =>
                `- ${c.bank} ${c.type}: ${c.label.toLowerCase()} ${c.value}${c.detail ? ` (${c.detail})` : ""}`
            )
          : p.rows.map(line)
      const columns =
        p.kind === "section"
          ? p.columns?.map((c) => `${c.label}: ${c.value}`).join(" · ")
          : undefined
      const empty = !rows.length && !columns ? p.empty : undefined
      return [
        `${p.title}${p.note ? ` — ${p.note}` : ""}`,
        ...rows,
        columns,
        p.kind === "section" ? p.more : undefined,
        empty,
      ]
        .filter(Boolean)
        .join("\n")
    })
    .concat(view.notice ?? [])
    .reduce((text, part) => `${text}\n\n${part}`, [view.heading, view.subheading].filter(Boolean).join("\n"))
    .trimStart()
}
