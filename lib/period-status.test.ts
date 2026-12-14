import { test } from "node:test"
import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { require as requireTsx } from "tsx/cjs/api"
import { formatCLP } from "./finance-format.ts"
import { closedPeriodLine, isFuturePeriod, periodStatus } from "./period-status.ts"
import { periodOfDay } from "../arch/shared/billing-cycle.ts"
import { Money } from "../arch/v1/domain/finance/money.ts"
import {
  getBudgetView,
  getPreviousMonthDebt,
} from "../arch/v1/application/finance-use-cases/finance-read.ts"

const NOV_2026 = { year: 2026, month: 11 }

for (const mode of ["calendar", "card_cycle"] as const) {
  test(`${mode}: el cierre separa los $20.000 por conciliar y coincide con el arrastre del mes siguiente`, async () => {
    const { PeriodSummary }: typeof import("../components/finance/month-status") =
      requireTsx("../components/finance/month-status.tsx", import.meta.url)
    const period = { year: 2026, month: 10 }
    const base = {
      userId: "u", accountId: "a", date: new Date("2026-10-10"), categoryId: null,
      status: "confirmed", direction: "debit", isInternal: false, creditKind: null,
    }
    const income = { ...base, id: "sueldo", amount: Money.of(100_000, "CLP"), direction: "credit", creditKind: "income" }
    const bill = { ...base, id: "cuenta", amount: Money.of(20_000, "CLP"), status: "pending" }
    const deps = {
      budgetPeriod: { get: async () => ({ mode, overrides: {} }) },
      categories: { listByUser: async () => [], listLimitsByUser: async () => [] },
      monthlyBudgets: { listByUser: async () => [{ ...period, globalLimit: Money.of(100_000, "CLP") }] },
      transactions: {
        listByUserPeriod: async () => [income, bill, { ...base, id: "gasto", amount: Money.of(90_000, "CLP") }],
      },
    } as unknown as Parameters<typeof getBudgetView>[0]

    async function renderSummary(current: typeof period) {
      const plan = await getBudgetView(deps, "u", 2026, 10)
      const status = periodStatus(period, current)
      const html = renderToStaticMarkup(createElement(PeriodSummary, {
        period, current, status, daysLeft: status === "current" ? 2 : 0,
        globalLimit: plan.globalLimit, plan,
      }))
      const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")
      if (status === "closed") {
        const debt = await getPreviousMonthDebt(deps, "u", 2026, 11)
        assert.ok(text.includes(`Déficit para arrastrar ${formatCLP(debt)} `), text)
      }
      return { html, text }
    }

    const open = await renderSummary(period)
    assert.match(open.text, /Exceso del plan Cierra en 1 día \$10\.000/)
    assert.match(open.text, /Comprometido \$20\.000/)
    const { html, text } = await renderSummary(NOV_2026)
    assert.match(text, /cerró con \$10\.000 sin gastar/)
    assert.match(text, /Déficit para arrastrar \$0/)
    assert.match(text, /Por conciliar \$20\.000/)
    assert.match(html, /width:90%/)
    assert.doesNotMatch(text, /Faltó para el plan/)

    // Al confirmar, el exceso del tope es $10.000 y el déficit frente al ingreso es solo $5.000.
    bill.status = "confirmed"
    income.amount = Money.of(105_000, "CLP")
    assert.match((await renderSummary(NOV_2026)).text, /Déficit para arrastrar \$5\.000/)
  })
}

test("el 28 de octubre, octubre sigue abierto en calendario y ya cerró en el ciclo de tarjeta", () => {
  const period = { year: 2026, month: 10 }
  const day = "2026-10-28"
  const closings = { "2026-10": "2026-10-22" }
  assert.equal(periodStatus(period, periodOfDay(day, "calendar", closings)), "current")
  assert.equal(periodStatus(period, periodOfDay(day, "card_cycle", closings)), "closed")
  assert.equal(periodStatus(period, NOV_2026), "closed")
})

test("pres-periodo-futuro: un período que todavía no empieza no dice «cerró con»", () => {
  const plan = { globalLimit: 500000, spent: 0 }
  assert.doesNotMatch(closedPeriodLine({ period: { year: 2026, month: 12 }, current: NOV_2026, ...plan }), /cerr/i)
  // Borde del cambio de año: enero 2027 visto desde diciembre 2026 también es futuro.
  assert.doesNotMatch(closedPeriodLine({ period: { year: 2027, month: 1 }, current: { year: 2026, month: 12 }, ...plan }), /cerr/i)
  // El mes anterior sí cerró.
  assert.match(closedPeriodLine({ period: { year: 2026, month: 10 }, current: NOV_2026, ...plan }), /cerr/i)
})

test("pres-mes-pasado-excedido: octubre que se pasó del presupuesto dice cuánto se pasó, no «$0 sin gastar»", () => {
  const octubre = (spent: number) =>
    closedPeriodLine({ period: { year: 2026, month: 10 }, current: NOV_2026, globalLimit: 500000, spent })
  const pasado = octubre(530000)
  assert.ok(pasado.includes(formatCLP(30000)), pasado)
  assert.doesNotMatch(pasado, /sin gastar/)
  // Bordes: justo en el presupuesto cerró con $0 sin gastar; $1 más ya es pasarse por $1.
  assert.match(octubre(500000), /\$0 sin gastar/)
  const unPeso = octubre(500001)
  assert.match(unPeso, /\$1(?![\d.])/)
  assert.doesNotMatch(unPeso, /sin gastar/)
})

test("pres-mes-pasado-sin-comprometido: un compromiso que nunca se cobró no cuenta como gastado al cerrar", () => {
  const linea = closedPeriodLine({ period: { year: 2026, month: 10 }, current: NOV_2026, globalLimit: 500000, spent: 300000 })
  assert.match(linea, new RegExp(`cerró con ${formatCLP(200000).replace(/[$.]/g, "\\$&")} sin gastar`))
  assert.match(closedPeriodLine({ period: { year: 2026, month: 10 }, current: NOV_2026, globalLimit: 500000, spent: 530000 }), /por sobre el tope de gasto/)
})

test("isFuturePeriod: solo los meses posteriores al en curso, también al cruzar el año", () => {
  assert.equal(isFuturePeriod({ year: 2026, month: 12 }, NOV_2026), true)
  assert.equal(isFuturePeriod({ year: 2027, month: 1 }, { year: 2026, month: 12 }), true)
  assert.equal(isFuturePeriod(NOV_2026, NOV_2026), false)
  assert.equal(isFuturePeriod({ year: 2026, month: 10 }, NOV_2026), false)
})

test("La categoría conserva los pendientes por conciliar sin descontarlos del cierre", () => {
  const { categoryAmounts } = requireTsx("../components/finance/category-detail-sheet.tsx", import.meta.url)
  const category={available:40_000,free:20_000,committed:20_000}
  assert.deepEqual(categoryAmounts(category,false),{free:20_000, reserved:20_000})
  assert.deepEqual(categoryAmounts(category,true),{free:40_000, reserved:0})
})
