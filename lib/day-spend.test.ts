// Corre con: node --test lib/day-spend.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { dailyAllowance, dateOf, daysLeftIn } from "./day-spend.ts"

const tx = (
  date: string,
  amount: number,
  extra: Partial<{
    direction: string
    status: string
    isInternal: boolean
    amountClp: number | null
    categoryId: string | null
  }> = {}
) => ({
  date: `${date}T00:00:00.000Z`,
  direction: "debit",
  status: "confirmed",
  isInternal: false,
  categoryId: "plan",
  amount,
  amountClp: null,
  ...extra,
})

type Rango = { start: string; end: string }

function restriccionesDias(rango: Rango, hoy: string, restantes: number) {
  if (hoy < rango.start || hoy > rango.end)
    return restantes === 0 ? [] : ["Se asignaron días fuera del período"]
  const cierre = Date.parse(hoy) + (restantes - 1) * 86_400_000
  return cierre === Date.parse(rango.end) ? [] : ["Los días no llegan al cierre inclusive"]
}

test("Modelo · el último día disponible es el cierre y hoy también cuenta", () => {
  const rango = { start: "2028-02-28", end: "2028-03-01" }
  const bisiesto = restriccionesDias(rango, "2028-02-28", 3)
  if (!isDeepStrictEqual(bisiesto, [])) throw new Error(bisiesto.join(", "))
  const corto = restriccionesDias(rango, "2028-02-28", 2)
  if (!isDeepStrictEqual(corto, ["Los días no llegan al cierre inclusive"]))
    throw new Error(`Se omitió el 29 de febrero y el modelo devolvió ${JSON.stringify(corto)}`)
})

test("dateOf lee la fecha civil del ISO sin pasar por la zona horaria", () => {
  assert.equal(dateOf(tx("2026-09-08", 1)), "2026-09-08")
})

test("Solo quedan días para gastar dentro del ciclo, incluso al cruzar febrero o fin de año", () => {
  for (const rango of [
    { start: "2026-12-23", end: "2027-01-22" },
    { start: "2028-02-01", end: "2028-02-29" },
    { start: "2028-02-29", end: "2028-02-29" },
  ]) {
    for (let dia = Date.parse(rango.start) - 86_400_000; dia <= Date.parse(rango.end) + 86_400_000; dia += 86_400_000) {
      const hoy = new Date(dia).toISOString().slice(0, 10)
      const dias = daysLeftIn(rango, hoy)
      assert.deepEqual(restriccionesDias(rango, hoy, dias), [], JSON.stringify({ rango, hoy, dias }))
    }
  }
})

test("daysLeftIn cuenta desde hoy hasta el fin del rango, hoy incluido", () => {
  const oct = { start: "2026-09-23", end: "2026-10-22" }
  assert.equal(daysLeftIn(oct, "2026-09-28"), 25)
  assert.equal(daysLeftIn(oct, "2026-10-22"), 1)
  assert.equal(daysLeftIn(oct, "2026-10-23"), 0) // fuera del rango
  // Modo débito: igual que antes (30/09 − 28/09 + 1).
  assert.equal(
    daysLeftIn({ start: "2026-09-01", end: "2026-09-30" }, "2026-09-28"),
    3
  )
})

function pesosPorDia(libre: number, dias: number) {
  if (dias === 0) return 0
  const pesos = Math.max(0, libre)
  const resto = pesos % dias
  return (pesos - resto) / dias + (2 * resto >= dias ? 1 : 0)
}

test("Fórmula · al repartir el disponible diario se redondea medio peso hacia arriba", () => {
  const diario = pesosPorDia(101, 2)
  if (diario !== 51) throw new Error(`101 CLP en dos días debía dar 51 al día, dio ${diario}`)
  const cerrado = pesosPorDia(100_000, 0)
  if (cerrado !== 0) throw new Error(`Con el mes cerrado se esperaban 0 CLP, dio ${cerrado}`)
})

test("dailyAllowance reparte lo libre en los días que quedan y nunca baja de cero", () => {
  for (const [libre, dias] of [[673_070, 23], [-5_000, 23], [100_000, 0], [101, 2], [100, 3]]) {
    const esperado = pesosPorDia(libre, dias)
    const real = dailyAllowance(libre, dias)
    assert.equal(real, esperado, `${libre} CLP en ${dias} días`)
  }
})
