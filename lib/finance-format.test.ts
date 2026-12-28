import { test } from "node:test"
import assert from "node:assert/strict"
import {
  categoryUsageLine,
  formatShortDateHeader,
  movementTitle,
  quartileVar,
  statusVar,
  usageBarPct,
  usagePct,
} from "./finance-format.ts"
import { categoryStatus } from "../arch/v1/application/finance-use-cases/budget-formulas.ts"
import { Money } from "../arch/v1/domain/finance/money.ts"

test("con límite 0 no hay porcentaje que mostrar", () => {
  assert.equal(usagePct(45_000, 0), null)
  assert.equal(usagePct(0, 0), null)
})

test("con límite, el porcentaje es la proporción usada", () => {
  assert.equal(usagePct(50_000, 200_000), 25)
  assert.equal(usagePct(0, 200_000), 0)
  assert.equal(usagePct(300_000, 200_000), 150)
})

test("la barra con límite 0 se llena solo si hay gasto", () => {
  assert.equal(usageBarPct(45_000, 0), 100)
  assert.equal(usageBarPct(0, 0), 0)
})

test("la barra nunca pasa del 100%", () => {
  assert.equal(usageBarPct(300_000, 200_000), 100)
  assert.equal(usageBarPct(50_000, 200_000), 25)
})

test("la línea de uso del modal: gasto con tope lleva semáforo", () => {
  assert.deepEqual(
    categoryUsageLine({
      type: "expense",
      used: 50_000,
      limit: 200_000,
      status: "bueno",
    }),
    { text: "$50.000 de $200.000", color: statusVar("bueno") }
  )
  assert.deepEqual(
    categoryUsageLine({
      type: "expense",
      used: 250_000,
      limit: 200_000,
      status: "excedido",
    }),
    { text: "$250.000 de $200.000", color: statusVar("excedido") }
  )
})

test("la línea de uso del modal: sin tope solo el monto, sin alerta", () => {
  assert.deepEqual(
    categoryUsageLine({
      type: "expense",
      used: 45_000,
      limit: 0,
      status: "excedido",
    }),
    { text: "$45.000 sin tope", color: null }
  )
  assert.deepEqual(
    categoryUsageLine({ type: "expense", used: 45_000, limit: 0, status: "excedido", inPlan: true }),
    { text: "$45.000 de $0", color: statusVar("excedido") }
  )
})

test("la línea de uso del modal: ingreso no consume presupuesto", () => {
  assert.equal(
    categoryUsageLine({
      type: "income",
      used: 800_000,
      limit: 1_000_000,
      status: "moderado",
    }),
    null
  )
})

test("con límite 0 el color sigue el criterio de categoryStatus", () => {
  const cero = Money.zero("CLP")
  const gasto = Money.of(45_000, "CLP")
  assert.equal(
    quartileVar(usageBarPct(45_000, 0)),
    statusVar(categoryStatus(gasto, cero))
  )
  assert.equal(
    quartileVar(usageBarPct(0, 0)),
    statusVar(categoryStatus(cero, cero))
  )
})

test("formatShortDateHeader abrevia el día y el mes para el selector de día", () => {
  assert.equal(formatShortDateHeader("2020-10-31T00:00:00.000Z"), "Sáb 31 oct")
})

const nombreVisible = (palabras: string[]) =>
  palabras.map((p) => p[0].toUpperCase() + p.slice(1)).join(" ")

test("Fórmula · nombre visible de una glosa del banco", () => {
  const calculado = nombreVisible(["pan", "centro"])
  if (calculado !== "Pan Centro") throw new Error(`Fórmula inválida: ${calculado}`)
})

test("el nombre del movimiento pierde el prefijo del banco y nada más", () => {
  const esperado = nombreVisible(["jumbo", "costanera"])
  const real = movementTitle("Pago:jumbo costanera")
  assert.equal(real, esperado)
  assert.equal(movementTitle("Pago:netflix.com anual"), "Netflix.com Anual")
  assert.equal(movementTitle("Pago:payu *uber eats"), "Payu *uber Eats")
  assert.equal(movementTitle("Pago:SII"), "SII")
  assert.equal(movementTitle("compra de pan"), "compra de pan")
  assert.equal(movementTitle("MERCPAGO*TIENDA"), "MERCPAGO*TIENDA")
  assert.equal(movementTitle("Pago:"), "Pago:")
})
