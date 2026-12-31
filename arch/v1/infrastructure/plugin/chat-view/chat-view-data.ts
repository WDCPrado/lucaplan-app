import type {
  AccountDTO,
  TransactionDTO,
} from "../../../application/finance-use-cases/finance-read.ts"
import {
  getBudgetView,
  getCategoryDetail,
  getCurrentLiquidity,
  getSpendByRange,
  listAccounts,
  listInstallmentsView,
  listTransactions,
} from "../../../application/finance-use-cases/finance-read.ts"
import { getPeriodPlan } from "../../../application/finance-use-cases/plan-period-use-case.ts"
import {
  currentBudgetPeriod,
  getBudgetPeriod,
  rangeOf,
  scopeBudgetPeriod,
} from "../../../application/finance-use-cases/budget-period-use-cases.ts"
import {
  getPaceFrequency,
  type PaceDeps,
} from "../../../application/finance-use-cases/pace-use-cases.ts"
import { listThirdPartyFunds } from "../../../application/finance-use-cases/third-party-fund-use-cases.ts"
import { PluginRejection } from "../../../application/plugin-use-cases/plugin-tools.ts"
import { daysOf, inPeriod } from "../../../../shared/billing-cycle.ts"
import { todayKey } from "../../../../shared/today.ts"
import { monthName } from "../../../../../lib/finance-format.ts"
import type {
  CHAT_VIEWS,
  ChatBlock,
  PluginToolInput,
} from "../../../../../lib/schemas/plugin.ts"
import {
  accountLabel,
  accountView,
  accountsView,
  budgetView,
  categoryView,
  comparedCategories,
  compareView,
  composeView,
  creditView,
  incomeView,
  installmentsView,
  monthView,
  movementsSection,
  noteMissingRate,
  overspendView,
  pendingPayments,
  pendingView,
  purchaseView,
  recurringView,
  thirdPartyView,
  paceParts,
  worstCategory,
  type ChatPeriod,
  type ChatView,
} from "./chat-view.ts"

type Deps = Parameters<typeof getPeriodPlan>[0] &
  Parameters<typeof listInstallmentsView>[0] &
  Parameters<typeof listThirdPartyFunds>[0] &
  PaceDeps
type Vista = (typeof CHAT_VIEWS)[number]
type Target = { nombre?: string; monto?: number }

const VIEW_OF: Record<Exclude<ChatBlock, "movimientos" | "terceros">, Vista> = {
  disponible: "mes",
  presupuesto: "presupuesto",
  compra: "compra",
  categorias: "presupuesto",
  categoria: "categoria",
  exceso: "exceso",
  sobre_tope: "exceso",
  pagos: "pagos",
  atrasados: "pagos",
  cuotas: "cuotas",
  cuotas_por_mes: "cuotas",
  credito: "credito",
  recurrentes: "recurrentes",
  cuentas: "cuentas",
  cuenta: "cuenta",
  uso_cuenta: "cuenta",
  ingresos: "ingresos",
  comparar: "comparar",
  mayor_alza: "comparar",
}

function once<T>(load: () => Promise<T>) {
  let value: Promise<T> | undefined
  return () => (value ??= load())
}

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()

export function findByName<T extends { id: string }>(
  items: T[],
  query: string,
  labelOf: (item: T) => string,
  kind: string
): T {
  const wanted = plain(query)
  const exact = items.filter(
    (i) => i.id === query || plain(labelOf(i)) === wanted
  )
  const matches = exact.length
    ? exact
    : items.filter((i) =>
        wanted.split(/\s+/).every((word) => plain(labelOf(i)).includes(word))
      )
  if (matches.length === 1) return matches[0]
  const options = (matches.length ? matches : items)
    .slice(0, 12)
    .map((i) => `${labelOf(i)} (id ${i.id})`)
    .join("; ")
  throw new PluginRejection(
    matches.length
      ? `Hay más de una opción para «${query}»: ${options}. Pregunta cuál y usa su id`
      : `No hay ${kind} con el nombre «${query}». ${options ? `Opciones: ${options}` : "Todavía no hay ninguna"}`
  )
}

const accountSearch = (a: AccountDTO) => `${accountLabel(a)} ${a.name}`

export async function getChatView(
  repositories: Deps,
  userId: string,
  input: PluginToolInput<"lucaplan_mostrar">,
  today = todayKey()
): Promise<ChatView> {
  const deps = await scopeBudgetPeriod(repositories, userId)
  const { year, month } =
    input.year !== undefined && input.month !== undefined
      ? { year: input.year, month: input.month }
      : await currentBudgetPeriod(deps, userId, today)
  const period: ChatPeriod = {
    year,
    month,
    range: await rangeOf(deps, userId, year, month),
    today,
    paceFrequency: await getPaceFrequency(repositories, userId),
  }
  const previous =
    month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 }
  const previousName = monthName(previous.month).toLowerCase()
  const budget = once(() =>
    getBudgetView(deps, userId, year, month, {
      today,
      frequency: period.paceFrequency,
    })
  )
  const plan = once(() => getPeriodPlan(deps, userId, year, month, today))
  const installments = once(() =>
    listInstallmentsView(deps, userId, new Date(`${today}T00:00:00.000Z`))
  )
  const transactions = once(() => listTransactions(deps, userId, year, month))
  const expenseCategory = async (nombre: string) =>
    findByName(
      (await deps.categories.listByUser(userId)).filter(
        (c) => c.type === "expense"
      ),
      nombre,
      (c) => c.name,
      "una categoría de gasto"
    )
  const detail = (id: string) =>
    getCategoryDetail(deps, userId, id, year, month)

  const withBudget = async (
    build: (b: Awaited<ReturnType<typeof budget>>) => ChatView
  ) => {
    const b = await budget()
    return noteMissingRate(build(b), b.exchangeRateUnavailable)
  }

  const buildView = async (
    vista: Vista,
    { nombre, monto }: Target
  ): Promise<ChatView> => {
    switch (vista) {
      case "mes": {
        const [b, p, i] = await Promise.all([budget(), plan(), installments()])
        return noteMissingRate(
          monthView(b, pendingPayments(p, i, period), period),
          b.exchangeRateUnavailable
        )
      }
      case "presupuesto":
        return withBudget((b) => budgetView(b, period))
      case "compra":
        return withBudget((b) => purchaseView(b, monto!, period))
      case "categoria": {
        const category = await expenseCategory(nombre!)
        const { mode } = await getBudgetPeriod(deps, userId)
        const parts = paceParts(period, mode === "card_cycle")
        const previousRange = await rangeOf(
          deps,
          userId,
          previous.year,
          previous.month
        )
        const [data, planned, spend, before] = await Promise.all([
          detail(category.id),
          budget(),
          getSpendByRange(deps, userId, period.range, parts),
          getSpendByRange(deps, userId, previousRange),
        ])
        return noteMissingRate(
          categoryView(
            {
              ...data,
              pace: planned.categories.find((c) => c.id === category.id)?.pace,
            },
            parts.map((range, i) => ({
              range,
              spent: spend.parts[i].byCategory[category.id] ?? 0,
            })),
            {
              name: monthName(previous.month),
              spent: before.parts[0].byCategory[category.id] ?? 0,
            },
            period
          ),
          data.exchangeRateUnavailable || before.exchangeRateUnavailable
        )
      }
      case "exceso": {
        const b = await budget()
        const worst = worstCategory(b)
        return noteMissingRate(
          overspendView(b, worst ? await detail(worst.id) : null, period),
          b.exchangeRateUnavailable
        )
      }
      case "cuotas":
        return installmentsView(await installments(), period)
      case "credito":
        return creditView(
          findByName(
            await installments(),
            nombre!,
            (p) => p.description,
            "un crédito o compra en cuotas"
          ),
          period
        )
      case "recurrentes":
        return recurringView(await plan(), period)
      case "cuenta": {
        const account = findByName(
          await listAccounts(deps, userId),
          nombre!,
          accountSearch,
          "una cuenta"
        )
        return accountView(account, await transactions(), period)
      }
      case "ingresos":
        return incomeView(await plan(), period)
      case "comparar": {
        const range = await rangeOf(deps, userId, previous.year, previous.month)
        const elapsed = daysOf(period.range).filter((d) => d <= today).length
        const current = inPeriod(today, period.range)
        const until = current
          ? (daysOf(range)[elapsed - 1] ?? range.end)
          : range.end
        const [categories, now, before] = await Promise.all([
          deps.categories.listByUser(userId),
          getSpendByRange(deps, userId, period.range, [
            current ? { start: period.range.start, end: today } : period.range,
          ]),
          getSpendByRange(deps, userId, range, [
            { start: range.start, end: until },
          ]),
        ])
        const data = {
          names: Object.fromEntries(
            categories
              .filter((c) => c.type === "expense")
              .map((c) => [c.id, c.name])
          ),
          now: now.parts[0],
          before: before.parts[0],
        }
        const first = comparedCategories(data)[0]
        const risen: { name: string; transactions: TransactionDTO[] } | null =
          first?.id && first.now > first.before ? await detail(first.id) : null
        return noteMissingRate(
          compareView(data, risen, previousName, period),
          now.exchangeRateUnavailable || before.exchangeRateUnavailable
        )
      }
      case "pagos": {
        const [p, i] = await Promise.all([plan(), installments()])
        return pendingView(pendingPayments(p, i, period), period)
      }
      case "cuentas": {
        const [accounts, liquidity] = await Promise.all([
          listAccounts(deps, userId),
          getCurrentLiquidity(deps, userId),
        ])
        return accountsView(accounts, liquidity)
      }
    }
  }

  if (!input.bloques) return buildView(input.vista!, input)

  const views = new Map<string, Promise<ChatView>>()
  const viewOnce = (vista: Vista, { nombre, monto }: Target) => {
    const key = JSON.stringify([vista, nombre, monto])
    const view = views.get(key) ?? buildView(vista, { nombre, monto })
    views.set(key, view)
    return view
  }
  const movements = async (nombre?: string): Promise<ChatView> => {
    const category = nombre ? await expenseCategory(nombre) : null
    const title = category
      ? `Movimientos de ${category.name}`
      : "Últimos movimientos"
    const rows = category
      ? (await detail(category.id)).transactions
      : await transactions()
    return {
      title,
      pieces: [{ ...movementsSection(title, rows), block: "movimientos" }],
    }
  }
  return composeView(
    input.titulo,
    await Promise.all(
      input.bloques.map(async ({ bloque: block, ...target }) => ({
        block,
        view:
          block === "movimientos"
            ? await movements(target.nombre)
            : block === "terceros"
              ? thirdPartyView(await listThirdPartyFunds(repositories, userId))
              : await viewOnce(VIEW_OF[block], target),
      }))
    ),
    period
  )
}
