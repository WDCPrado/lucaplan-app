import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { installmentsDue, limitShares } from "./plan-bars.ts"

type Tope = { gastado: number; comprometido: number; tope: number }
type Barra = { spent: number; committed: number; over: boolean }

function restriccionesTope(e: Tope, s: Barra): string[] {
  const errores: string[] = []
  const cerca = (a: number, b: number) => Math.abs(a - b) < 1e-9
  if (s.spent < 0 || s.committed < 0 || s.spent + s.committed > 100 + 1e-9) errores.push("los tramos caben en la barra")
  if (s.over !== (e.gastado > e.tope)) errores.push("es roja solo si lo gastado pasa el tope")
  if (s.over && s.spent !== 100) errores.push("pasado el tope, lo gastado llena la barra")
  if (e.tope > 0 && e.gastado >= 0 && !s.over && !cerca(s.spent * e.tope, e.gastado * 100)) errores.push("lo gastado se ve completo")
  if (e.tope > 0 && e.gastado >= 0 && e.gastado + e.comprometido <= e.tope && !cerca(s.committed * e.tope, e.comprometido * 100)) errores.push("si cabe, lo comprometido se ve completo")
  return errores
}

test("Modelo · lo gastado manda en la barra y lo comprometido ocupa lo que queda", () => {
  const caso = { gastado: 90, comprometido: 40, tope: 100 }
  if (!isDeepStrictEqual(restriccionesTope(caso, { spent: 90, committed: 10, over: false }), [])) throw new Error("El modelo rechaza la barra correcta")
  if (!isDeepStrictEqual(restriccionesTope(caso, { spent: 60, committed: 40, over: false }), ["lo gastado se ve completo"])) throw new Error("El modelo acepta recortar lo gastado")
})

test("Una categoría pasada del tope se ve roja aunque tenga pagos comprometidos", () => {
  const caso = { gastado: 120, comprometido: 100, tope: 100 }
  assert.deepEqual(restriccionesTope(caso, limitShares(caso.gastado, caso.comprometido, caso.tope)), [])
  for (const tope of [0, 1, 3, 100, 90001])
    for (const gastado of [-5, 0, 1, 2, 99, 100, 101, 90001, 90002])
      for (const comprometido of [0, 1, 50, 100, 200000])
        assert.deepEqual(restriccionesTope({ gastado, comprometido, tope }, limitShares(gastado, comprometido, tope)), [], JSON.stringify({ gastado, comprometido, tope }))
})

type Cuota = { status: "paid" | "outside_app" | "billed" | "overdue" | "upcoming"; dueDate: string }

function restriccionesCuotas(cuotas: Cuota[], proyectado: boolean, porPagar: number): string[] {
  let espera = 0
  for (const { status, dueDate } of cuotas) {
    if (status === "overdue" || status === "billed") espera++
    if (status === "upcoming" && dueDate.slice(0, 7) === "2026-12") espera++
  }
  return porPagar === (proyectado ? 0 : espera) ? [] : ["toca pagar las atrasadas y la de este mes"]
}

const cuota = (status: Cuota["status"], mes: string): Cuota => ({ status, dueDate: `${mes}-05T00:00:00.000Z` })

test("Modelo · toca pagar las cuotas atrasadas y la pendiente de este mes", () => {
  const cuotas = [cuota("paid", "2026-10"), cuota("overdue", "2026-11"), cuota("upcoming", "2026-12"), cuota("upcoming", "2027-01")]
  if (!isDeepStrictEqual(restriccionesCuotas(cuotas, false, 2), [])) throw new Error("El modelo rechaza 2 cuotas por pagar")
  if (!isDeepStrictEqual(restriccionesCuotas(cuotas, false, 1), ["toca pagar las atrasadas y la de este mes"])) throw new Error("El modelo olvida la cuota atrasada")
})

test("Las cuotas naranjas son las atrasadas más la de este mes y ninguna futura", () => {
  const periodo = { start: "2026-12-01", end: "2026-12-31" }
  const atrasadaConMesPagado = [cuota("overdue", "2026-11"), cuota("paid", "2026-12"), cuota("upcoming", "2027-01")]
  assert.deepEqual(restriccionesCuotas(atrasadaConMesPagado, false, installmentsDue({ projected: false, items: atrasadaConMesPagado }, periodo)), [])
  const parteEnEnero = [cuota("upcoming", "2027-01"), cuota("upcoming", "2027-02")]
  assert.equal(installmentsDue({ projected: false, items: parteEnEnero }, periodo), 0)
  const ambas = [cuota("overdue", "2026-11"), cuota("upcoming", "2026-12")]
  assert.equal(installmentsDue({ projected: false, items: ambas }, periodo), 2)
  assert.equal(installmentsDue({ projected: true, items: ambas }, periodo), 0)
  const facturada = [cuota("billed", "2026-11"), cuota("upcoming", "2026-12")]
  assert.equal(installmentsDue({ projected: false, items: facturada }, periodo), 2)
  const cicloEnero = { start: "2026-12-23", end: "2027-01-21" }
  assert.equal(installmentsDue({ projected: false, items: parteEnEnero }, cicloEnero), 1)
})
