// Corre con: node --test lib/spend-pace.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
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
  assert.deepEqual(spendPace([], 0, -1), { ideal: [0], cumulative: [0], diff: 0 })
  const esperado = diferenciaCLP(0, 100_000, 2, 0)
  const real = spendPace([1000, 2000], 100000, -1)
  assert.deepEqual(real.cumulative, [0])
  assert.equal(real.diff, esperado)
})

type Periodo = { gastos: number[]; meta: number; hoy: number }

function restriccionesCurva(
  { gastos, meta, hoy }: Periodo,
  { ideal, cumulative, diff }: ReturnType<typeof spendPace>
) {
  const dias = gastos.length
  const errores: string[] = []
  if (ideal.length !== dias + 1 || ideal[0] !== 0 || ideal[dias] !== meta)
    errores.push("La meta debe ir desde cero hasta el presupuesto")
  // La línea ideal aún no se redondea a pesos. Cada punto conserva la proporción del mes.
  if (ideal.some((punto, i) => !(Math.abs(punto * dias - meta * i) < 0.000001)))
    errores.push("La meta diaria perdió la proporción del período")
  if (cumulative.length !== hoy + 2 || cumulative[0] !== 0)
    errores.push("El acumulado debe ir desde cero hasta hoy")
  for (let i = 0; i <= hoy; i++) {
    if (cumulative[i + 1] - cumulative[i] !== gastos[i])
      errores.push(`El gasto del día ${i + 1} no coincide`)
  }
  const gastado = gastos.slice(0, hoy + 1).reduce((a, b) => a + b, 0)
  if (diff !== diferenciaCLP(gastado, meta, dias, hoy + 1))
    errores.push("La diferencia de hoy no cuadra en pesos")
  return errores
}

test("Modelo · la curva conserva el día de cada gasto además del total", () => {
  const mes = { gastos: [2, 5], meta: 9, hoy: 1 }
  const curva = { ideal: [0, 4.5, 9], cumulative: [0, 2, 7], diff: -2 }
  const valida = restriccionesCurva(mes, curva)
  if (!isDeepStrictEqual(valida, [])) throw new Error(valida.join(", "))
  const invertida = restriccionesCurva(mes, { ...curva, cumulative: [0, 5, 7] })
  if (!isDeepStrictEqual(invertida, ["El gasto del día 1 no coincide", "El gasto del día 2 no coincide"]))
    throw new Error(`Los gastos se intercambiaron y el modelo devolvió ${JSON.stringify(invertida)}`)
})

test("Cada día mantiene su gasto y la curva ideal llega al tope sin anticipar compras", () => {
  for (const dias of [1, 2, 7, 28, 29, 30, 31]) {
    const gastos = Array.from({ length: dias }, (_, i) => (i * 137) % 503)
    for (const meta of [0, 1, 999, 100_001]) {
      for (let hoy = -1; hoy < dias; hoy++) {
        const real = spendPace(gastos, meta, hoy)
        const periodo = { gastos, meta, hoy }
        assert.deepEqual(restriccionesCurva(periodo, real), [], JSON.stringify(periodo))
      }
    }
  }
})
