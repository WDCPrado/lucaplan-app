import assert from "node:assert/strict"
import test from "node:test"
import { createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { require as requireTsx } from "tsx/cjs/api"

const { PlanSummary }: typeof import("../components/finance/financial-health-meter") =
  requireTsx("../components/finance/financial-health-meter.tsx", import.meta.url)

const { SourceStatus }: typeof import("../components/finance/income-sources/income-progress") =
  requireTsx("../components/finance/income-sources/income-progress.tsx", import.meta.url)

function text(element: ReactElement) {
  return renderToStaticMarkup(element).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
}

// Una fuente recibió $20.000 de más y otra aún espera $40.000.
const progress = { expected: 100_000, received: 80_000, pending: 40_000 }
const plan = {
  spent: 90_000,
  committed: 0,
  spendable: { amount: 30_000, margin: 30_000, plannedLeft: 0, limitedBy: "margin" as const },
}

test("Inicio conserva el total del plan y muestra lo que falta por fuente aunque otra reciba de más", () => {
  const summary = text(createElement(PlanSummary, { ...plan, income: 120_000, incomeProgress: progress }))
  assert.match(summary, /Ingresos del plan \$120\.000/)
  assert.match(summary, /Recibido \$80\.000 Esperado \$100\.000 Pendiente \$40\.000/)
})

test("Al cierre solo lo recibido cubre el gasto y el saldo sin recibir queda como referencia", () => {
  const summary = text(createElement(PlanSummary, { ...plan, closed: true, income: 80_000, incomeProgress: progress }))
  assert.match(summary, /Déficit para arrastrar \$10\.000/)
  assert.match(summary, /Recibido \$80\.000 Esperado \$100\.000 Sin recibir \$40\.000/)
  assert.match(summary, /solo cuenta lo recibido/i)
  assert.doesNotMatch(summary, /pendiente/i)
})

test("Inicio distingue un ingreso completo de uno sin depósitos aunque ambos aporten lo mismo al plan", () => {
  const summary = (received: number, pending: number) => text(createElement(PlanSummary, {
    ...plan,
    income: 120_000,
    incomeProgress: { expected: 120_000, received, pending },
  }))
  assert.match(summary(0, 120_000), /Recibido \$0 Esperado \$120\.000 Pendiente \$120\.000/)
  const complete = summary(120_000, 0)
  assert.match(complete, /Recibido \$120\.000 Esperado \$120\.000 Pendiente \$0/)
  assert.doesNotMatch(complete, /incluye lo pendiente/)
})

test("Sin desglose de ingresos, Inicio conserva el total sin inventar depósitos", () => {
  const summary = text(createElement(PlanSummary, { ...plan, income: 120_000 }))
  assert.match(summary, /Ingresos \$120\.000/)
  assert.doesNotMatch(summary, /Recibido|Esperado|Pendiente/)
})

test("Ajustar plan muestra cuánto llegó de un ingreso parcial y cuánto faltó al cerrar", () => {
  const period = { status: "partial" as const, expected: 100_000, received: 35_000, pending: 65_000, credits: [] }
  const open = text(createElement(SourceStatus, { period, currency: "CLP", closed: false }))
  assert.equal(open, "Abono parcial Recibido $35.000 Esperado $100.000 Pendiente $65.000")
  const closed = text(createElement(SourceStatus, { period, currency: "CLP", closed: true }))
  assert.equal(closed, "Abono parcial Recibido $35.000 Esperado $100.000 Sin recibir $65.000")
})

test("Un ingreso completo conserva el monto esperado si llegó más y muestra pendiente cero", () => {
  const row = text(createElement(SourceStatus, {
    period: { status: "received", expected: 100, received: 115.5, pending: 0, credits: [] },
    currency: "USD",
    closed: false,
  }))
  assert.equal(row, "Completo Recibido US$115,50 Esperado US$100,00 Pendiente US$0,00")
})

test("Sin depósitos el programado muestra cero recibido y todo el monto pendiente", () => {
  const row = text(createElement(SourceStatus, {
    period: { status: "pending", expected: 100_000, received: 0, pending: 100_000, credits: [] },
    currency: "CLP",
    closed: false,
  }))
  assert.equal(row, "Sin depósitos Recibido $0 Esperado $100.000 Pendiente $100.000")
})

test("Un ingreso fuera del período no figura como un depósito pendiente", () => {
  const row = text(createElement(SourceStatus, {
    period: { status: "none", expected: 0, received: 0, pending: 0, credits: [] },
    currency: "CLP",
    closed: false,
  }))
  assert.equal(row, "Sin ingreso este período")
})
