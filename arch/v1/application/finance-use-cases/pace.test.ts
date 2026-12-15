// Ritmo de gasto por categoría: período (día / semana calendario recortada al mes), gastado del
// período, presupuesto estable y semáforo 80/100.
// Corre con: node --test arch/v1/application/finance-use-cases/pace.test.ts
// Referencia de calendario: enero 2026 empieza jueves 1; el primer lunes es el 5; termina sábado 31.
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { Money } from "../../domain/finance/money.ts"
import type { Transaction } from "../../domain/finance/finance.domain.ts"
import {
  computeCategoryPace,
  pacePeriod,
  paceStatus,
} from "./budget-formulas.ts"
import { periodRange, type PeriodRange } from "../../../shared/billing-cycle.ts"

const clp = (n: number) => Money.of(n, "CLP")

const tx = (day: number, amount: number, over: Partial<Transaction> = {}): Transaction => ({
  id: `t${day}-${amount}`,
  userId: "u1",
  accountId: "a1",
  categoryId: "c1",
  amount: clp(amount),
  direction: "debit",
  description: "",
  date: new Date(Date.UTC(2026, 0, day)),
  status: "confirmed",
  isInternal: false,
  externalId: null,
  ...over,
})

const jan = (day: number) => `2026-01-${String(day).padStart(2, "0")}`
const ENERO = periodRange(2026, 1, "calendar", {})

// --- pacePeriod ---

// Una semana comienza el lunes o el día de apertura del ciclo. Solo los extremos
// del período pueden recortarla. Verificamos los límites sin calcular el tramo.
function restriccionesSemana(
  hoy: string,
  periodo: PeriodRange,
  porCiclo: boolean,
  semana: PeriodRange
) {
  const errores: string[] = []
  const { start, end } = semana
  if (start > hoy || end < hoy) errores.push("La semana no incluye hoy")
  if (start < periodo.start || end > periodo.end) errores.push("Se mezclaron períodos")
  if (Date.parse(end) - Date.parse(start) >= 7 * 86_400_000)
    errores.push("La semana supera siete días")
  const primerDia = porCiclo ? new Date(periodo.start).getUTCDay() : 1
  if (start !== periodo.start && new Date(start).getUTCDay() !== primerDia)
    errores.push("El inicio no coincide con el corte semanal")
  if (end !== periodo.end && (new Date(end).getUTCDay() + 1) % 7 !== primerDia)
    errores.push("El fin no coincide con el corte semanal")
  return errores
}

test("Modelo · los cortes semanales respetan el inicio y el cierre del período", () => {
  const ciclo = { start: "2026-10-23", end: "2026-11-20" }
  const tramo = { start: "2026-10-23", end: "2026-10-29" }
  const valida = restriccionesSemana("2026-10-24", ciclo, true, tramo)
  if (!isDeepStrictEqual(valida, [])) throw new Error(valida.join(", "))
  const recortada = restriccionesSemana("2026-10-24", ciclo, false, tramo)
  if (!isDeepStrictEqual(recortada, ["El fin no coincide con el corte semanal"]))
    throw new Error(`Una semana calendario no termina en jueves, dio ${JSON.stringify(recortada)}`)
})

test("pacePeriod daily: el período es solo hoy", () => {
  assert.deepEqual(pacePeriod(jan(7), "daily", ENERO), { start: "2026-01-07", end: "2026-01-07" })
})

test("pacePeriod weekly: semana calendario lunes–domingo", () => {
  // Miércoles 7 → su semana es lunes 5 a domingo 11.
  assert.deepEqual(pacePeriod(jan(7), "weekly", ENERO), { start: "2026-01-05", end: "2026-01-11" })
})

test("pacePeriod weekly recorta la semana al inicio del mes", () => {
  // Viernes 2: su lunes es el 29 de diciembre → dentro de enero la semana va del 1 al 4.
  assert.deepEqual(pacePeriod(jan(2), "weekly", ENERO), { start: "2026-01-01", end: "2026-01-04" })
})

test("pacePeriod weekly recorta la semana al final del mes", () => {
  // Viernes 30: lunes 26; el domingo real (1 feb) queda fuera → hasta el sábado 31.
  assert.deepEqual(pacePeriod(jan(30), "weekly", ENERO), { start: "2026-01-26", end: "2026-01-31" })
})

test("pacePeriod weekly en modo tarjeta: recorta la semana al inicio del ciclo", () => {
  // Octubre 2026 en modo tarjeta va del 23/09 (miércoles) al 22/10. El jueves 24/09 su semana
  // (lunes 21 → domingo 27) empieza antes del ciclo: dentro de octubre va del 23 al 27.
  const octubre = periodRange(2026, 10, "card_cycle", {})
  assert.deepEqual(pacePeriod("2026-09-24", "weekly", octubre), {
    start: "2026-09-23",
    end: "2026-09-27",
  })
})

test("Cada fecha pertenece a su semana, tanto por calendario como desde el inicio del ciclo", () => {
  const fecha = (dia: number) => new Date(Date.UTC(2028, 1, dia)).toISOString().slice(0, 10)
  for (let inicio = 1; inicio <= 7; inicio++) {
    const periodo = { start: fecha(inicio), end: fecha(inicio + 29) }
    for (const porCiclo of [false, true]) {
      for (let i = 0; i < 30; i++) {
        const hoy = fecha(inicio + i)
        const real = pacePeriod(hoy, "weekly", periodo, porCiclo)
        assert.deepEqual(
          restriccionesSemana(hoy, periodo, porCiclo, real),
          [],
          JSON.stringify({ hoy, periodo, porCiclo, real })
        )
      }
    }
  }
})

// --- computeCategoryPace ---

// Solo los cargos confirmados de la categoría dentro del tramo, elegidos a mano en cada caso.
function formulaGastado(...cargosCLP: number[]) {
  return cargosCLP.reduce((total, cargo) => total + cargo, 0)
}

test("Fórmula · el gasto del tramo suma solo los cargos que cuentan para el ritmo", () => {
  const obtenido = formulaGastado(10_000, 6_000)
  if (obtenido !== 16_000) throw new Error(`10.000 + 6.000 debían sumar 16.000 CLP, dio ${obtenido}`)
  const vacio = formulaGastado()
  if (vacio !== 0) throw new Error(`Sin cargos esperaba 0 CLP, dio ${vacio}`)
})

function formulaPresupuesto(saldoInicialCLP: number, diasHastaCierre: number, diasDelTramo: number) {
  // Se descarta el resto en pesos por día antes de sumar los días del tramo.
  const diario = BigInt(Math.max(0, saldoInicialCLP)) / BigInt(diasHastaCierre)
  return Number(diario * BigInt(diasDelTramo))
}

test("Fórmula · el presupuesto reparte el saldo inicial en pesos enteros por día", () => {
  const diario = formulaPresupuesto(250_000, 25, 1)
  if (diario !== 10_000) throw new Error(`250.000 en 25 días debían dar 10.000 CLP, dio ${diario}`)
  const semana = formulaPresupuesto(290_000, 27, 7)
  if (semana !== 75_180) throw new Error(`7 días a 10.740 debían dar 75.180 CLP, dio ${semana}`)
  const sinMargen = formulaPresupuesto(-5_000, 25, 1)
  if (sinMargen !== 0) throw new Error(`Con saldo negativo esperaba 0 CLP, dio ${sinMargen}`)
})

function formulaEstado(gastadoCLP: number, presupuestoCLP: number) {
  if (gastadoCLP > presupuestoCLP) return "excedido"
  return gastadoCLP > 0 && 5 * gastadoCLP >= 4 * presupuestoCLP ? "alerta" : "ok"
}

test("Fórmula · el ritmo avisa desde cuatro quintos y se excede al pasar el presupuesto", () => {
  const sinGasto = formulaEstado(0, 0)
  if (sinGasto !== "ok") throw new Error(`Sin gasto ni presupuesto esperaba ok, dio ${sinGasto}`)
  const bajo = formulaEstado(7_999, 10_000)
  if (bajo !== "ok") throw new Error(`7.999 de 10.000 CLP debían dar ok, dio ${bajo}`)
  const alerta = formulaEstado(4, 5)
  if (alerta !== "alerta") throw new Error(`4 de 5 CLP debían dar alerta, dio ${alerta}`)
  const justo = formulaEstado(5, 5)
  if (justo !== "alerta") throw new Error(`5 de 5 CLP debían dar alerta, dio ${justo}`)
  const exceso = formulaEstado(1, 0)
  if (exceso !== "excedido") throw new Error(`1 CLP sin presupuesto debía dar excedido, dio ${exceso}`)
})

test("daily: gastado de hoy vs presupuesto del día (disponible al inicio ÷ días restantes)", () => {
  // Límite 310.000; gastado: 60.000 el día 3 + 16.000 hoy (día 7) → available 234.000.
  const txs = [tx(3, 60000), tx(7, 10000), tx(7, 6000)]
  const gastado = formulaGastado(10_000, 6_000)
  const esperado = formulaPresupuesto(310_000 - 60_000, 25, 1)
  const estado = formulaEstado(gastado, esperado)
  const real = computeCategoryPace("c1", clp(234000), txs, jan(7), "daily", ENERO)
  assert.equal(real.spent.toMajor(), gastado)
  assert.equal(real.budget.toMajor(), esperado)
  assert.equal(paceStatus(real.spent, real.budget), estado)
})

test("weekly: acumula desde el lunes y excluye lo anterior a la semana", () => {
  // Límite 350.000; gastos: día 3 (fuera de la semana 5–11), lunes 5 y miércoles 7.
  const txs = [tx(3, 60000), tx(5, 20000), tx(7, 30000)]
  const gastado = formulaGastado(20_000, 30_000)
  const esperado = formulaPresupuesto(350_000 - 60_000, 27, 7)
  const estado = formulaEstado(gastado, esperado)
  const real = computeCategoryPace("c1", clp(240000), txs, jan(7), "weekly", ENERO)
  assert.equal(real.spent.toMajor(), gastado)
  assert.equal(real.budget.toMajor(), esperado)
  assert.equal(paceStatus(real.spent, real.budget), estado)
})

test("weekly: registrar un gasto sube el gastado pero NO mueve el presupuesto", () => {
  const esperado = formulaPresupuesto(350_000 - 60_000, 27, 7)
  const gastadoAntes = formulaGastado(20_000, 30_000)
  const before = computeCategoryPace(
    "c1",
    clp(240000),
    [tx(3, 60000), tx(5, 20000), tx(7, 30000)],
    jan(7),
    "weekly",
    ENERO
  )
  assert.equal(before.spent.toMajor(), gastadoAntes)
  assert.equal(before.budget.toMajor(), esperado)
  // Mismo escenario + un gasto nuevo de hoy por 10.000 (available baja a 230.000).
  const gastadoDespues = formulaGastado(20_000, 30_000, 10_000)
  const after = computeCategoryPace(
    "c1",
    clp(230000),
    [tx(3, 60000), tx(5, 20000), tx(7, 30000), tx(7, 10000)],
    jan(7),
    "weekly",
    ENERO
  )
  assert.equal(after.spent.toMajor(), gastadoDespues)
  assert.equal(after.budget.toMajor(), esperado)
  assert.equal(after.budget.toMajor(), before.budget.toMajor())
})

test("weekly: la semana recortada al inicio del mes prorratea sus días", () => {
  // Viernes 2 sin gastos: 300.000 para 31 días → 9.677 diarios × 4 días (1..4).
  const gastado = formulaGastado()
  const esperado = formulaPresupuesto(300_000, 31, 4)
  const real = computeCategoryPace("c1", clp(300000), [], jan(2), "weekly", ENERO)
  assert.equal(real.spent.toMajor(), gastado)
  assert.equal(real.budget.toMajor(), esperado)
})

test("ignora pending, internos, otras categorías y créditos", () => {
  const txs = [
    tx(7, 5000),
    tx(7, 99000, { status: "pending" }),
    tx(7, 99000, { isInternal: true }),
    tx(7, 99000, { categoryId: "otra" }),
    tx(7, 99000, { direction: "credit" }),
  ]
  const esperado = formulaGastado(5_000)
  const real = computeCategoryPace("c1", clp(100000), txs, jan(7), "daily", ENERO)
  assert.equal(real.spent.toMajor(), esperado)
})

test("sin margen al inicio del período: presupuesto $0 y excedido solo si se gastó", () => {
  // Categoría ya pasada del tope antes de hoy (available −5.000, nada gastado hoy).
  const esperado = formulaPresupuesto(-5_000, 25, 1)
  const estado = formulaEstado(0, esperado)
  const real = computeCategoryPace("c1", clp(-5000), [], jan(7), "daily", ENERO)
  assert.equal(real.budget.toMajor(), esperado)
  assert.equal(paceStatus(real.spent, real.budget), estado)
  const conGasto = formulaEstado(1, 0)
  assert.equal(paceStatus(clp(1), clp(0)), conGasto)
})

test("modo tarjeta: los días que quedan se cuentan hasta el cierre, no hasta fin de mes", () => {
  // Octubre 2026 en modo tarjeta: 23/09 → 22/10. Hoy 28/09 sin gastos: 250.000 para 25 días
  // (28/09 → 22/10) → 10.000 diarios.
  const octubre = periodRange(2026, 10, "card_cycle", {})
  const esperado = formulaPresupuesto(250_000, 25, 1)
  const real = computeCategoryPace("c1", clp(250000), [], "2026-09-28", "daily", octubre)
  assert.equal(real.budget.toMajor(), esperado)
})

test("paceStatus: <80% ok, 80–100% alerta, >100% excedido", () => {
  for (const gastado of [7_999, 8_000, 10_000, 10_001]) {
    const esperado = formulaEstado(gastado, 10_000)
    const real = paceStatus(clp(gastado), clp(10_000))
    assert.equal(real, esperado, `${gastado} de 10.000 CLP`)
  }
})

test("semana modo crédito comienza en inicio del ciclo, no el lunes calendario", () => {
  const cycle = { start: "2026-10-23", end: "2026-11-20" }
  assert.deepEqual(pacePeriod("2026-10-24", "weekly", cycle, true), { start: "2026-10-23", end: "2026-10-29" })
  assert.deepEqual(pacePeriod("2026-11-19", "weekly", cycle, true), { start: "2026-11-13", end: "2026-11-19" })
  assert.deepEqual(pacePeriod("2026-11-20", "weekly", cycle, true), { start: "2026-11-20", end: "2026-11-20" })
  assert.deepEqual(pacePeriod("2026-10-24", "daily", cycle, true), { start: "2026-10-24", end: "2026-10-24" })
  assert.deepEqual(pacePeriod("2026-10-24", "weekly", cycle), { start: "2026-10-23", end: "2026-10-25" })
})
