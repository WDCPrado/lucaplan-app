// Corre con: node --test lib/spend-pace.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { spendPace } from "./spend-pace.ts"

// En pesos enteros, la desviación se redondea una sola vez al final.
function diferenciaCLP(gastado: number, meta: number, dias: number, transcurridos: number) {
  const diferencia = gastado * dias - meta * transcurridos
  return Math.floor((2 * diferencia + dias) / (2 * dias))
}

test("Fórmula · el ritmo compara el acumulado con la fracción del plan hasta hoy", () => {
  const diferencia = diferenciaCLP(25_000, 100_000, 10, 3)
  if (diferencia !== -5_000) throw new Error(`25.000 menos 30.000 debía dar −5.000 CLP, dio ${diferencia}`)
  const cierre = diferenciaCLP(110_000, 100_000, 2, 2)
  if (cierre !== 10_000) throw new Error(`Al cierre se esperaban 10.000 CLP de exceso, dio ${cierre}`)
  const debajo = diferenciaCLP(50_000, 100_001, 2, 1)
  const encima = diferenciaCLP(50_001, 100_001, 2, 1)
  if (debajo !== 0 || encima !== 1)
    throw new Error(`−0,50 y 0,50 CLP debían dar 0 y 1, dieron ${debajo} y ${encima}`)
})

test("Al quedar a medio peso del ritmo ideal se redondea hacia el peso mayor", () => {
  const meta = 100_001
  // En CLP el cero de Math.round(−0,5) y el cero positivo son el mismo saldo.
  const diferenciaHoy = (gasto: number) => spendPace([gasto, 0], meta, 0).diff + 0
  for (const gasto of [49_999, 50_000, 50_001, 50_002]) {
    const esperado = diferenciaCLP(gasto, meta, 2, 1)
    const real = diferenciaHoy(gasto)
    assert.equal(real, esperado, `${gasto} CLP frente a una meta diaria de 50.000,50`)
  }
})

test("acumula hasta hoy y compara contra el ideal lineal del mismo día", () => {
  // 10 días, $100.000: el ideal sube $10.000 por día.
  const spend = [5000, 0, 20000, 0, 0, 99999, 0, 0, 0, 0]
  const esperado = diferenciaCLP(5_000 + 20_000, 100_000, 10, 3)
  const real = spendPace(spend, 100000, 2) // hoy = día 3
  assert.deepEqual(real.cumulative, [0, 5000, 5000, 25000]) // los días futuros no cuentan
  assert.equal(real.ideal[0], 0)
  assert.equal(real.ideal[10], 100000)
  assert.equal(real.diff, esperado)
})

test("en un mes cerrado compara el total contra el presupuesto", () => {
  const esperado = diferenciaCLP(60_000 + 50_000, 100_000, 2, 2)
  const real = spendPace([60000, 50000], 100000, 1)
  assert.equal(real.cumulative.at(-1), 110000)
  assert.equal(real.diff, esperado)
})

test("un período que aún no empieza no tiene curva", () => {
  const esperado = diferenciaCLP(0, 100_000, 2, 0)
  const real = spendPace([1000, 2000], 100000, -1)
  assert.deepEqual(real.cumulative, [0])
  assert.equal(real.diff, esperado)
})
