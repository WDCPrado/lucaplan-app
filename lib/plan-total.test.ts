import { test } from "node:test"
import assert from "node:assert/strict"
import { planTotal, previousMonthLabel, shouldSuggest } from "./plan-total.ts"


test("planTotal: sin deuda el total es la suma de los ingresos", () => {
  assert.equal(planTotal(1400000, 0), 1400000)
})

test("planTotal: la deuda del mes anterior se descuenta del ingreso", () => {
  assert.equal(planTotal(1400000, 150000), 1250000)
})

test("planTotal: una deuda mayor que el ingreso deja 0, nunca un negativo", () => {
  assert.equal(planTotal(1400000, 1600000), 0)
})

test("planTotal: una deuda igual al ingreso deja 0", () => {
  assert.equal(planTotal(1400000, 1400000), 0)
})

test("planTotal: sin ingresos no hay nada que repartir", () => {
  assert.equal(planTotal(0, 150000), 0)
})


test("shouldSuggest: un tope que ya sigue al ingreso no ofrece nada, aunque difiera del total", () => {
  assert.equal(shouldSuggest(1250000, 1000000, true), false)
  assert.equal(shouldSuggest(1250000, 1250000, true), false)
})

test("shouldSuggest: un tope fijado a mano y distinto del total se ofrece", () => {
  assert.equal(shouldSuggest(1250000, 1000000, false), true)
})

test("shouldSuggest: un tope igual al total pero sin la marca se ofrece, para que pase a seguir", () => {
  assert.equal(shouldSuggest(1250000, 1250000, false), true)
})

test("shouldSuggest: sin presupuesto definido no se ofrece nada", () => {
  assert.equal(shouldSuggest(1250000, null, false), false)
})

test("shouldSuggest: con el total en 0 no se ofrece dejar el presupuesto en cero", () => {
  assert.equal(shouldSuggest(0, 1000000, false), false)
  assert.equal(shouldSuggest(0, 0, false), false)
})


test("previousMonthLabel: dentro del mismo año va solo el nombre del mes", () => {
  assert.equal(previousMonthLabel(2026, 8), "julio")
})

test("previousMonthLabel: en enero se nombra el año para no dejar dudas", () => {
  assert.equal(previousMonthLabel(2026, 1), "diciembre de 2025")
})
