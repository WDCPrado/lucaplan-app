import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"

import { Money } from "../../domain/finance/money.ts"
import type { InstallmentPlan } from "../../domain/finance/installment.domain.ts"
import type { RecurringTemplate } from "../../domain/finance/recurring.domain.ts"
import type { PeriodMode, PeriodRange } from "../../../shared/billing-cycle.ts"
import { listInstallmentsView } from "./finance-read.ts"
import { getPeriodCommitments, getPeriodPlan } from "./plan-period-use-case.ts"

type Cuota = {
  deuda: string
  clase: "tarjeta" | "prestamo"
  proyectada?: boolean
  vence: string
  nominal: number
  pagado?: number
  fuera?: boolean
}
type Resumen = { total: number; proyectado: number; facturadoAntes: number; atrasadoAntes: number }

const CIERRES = { "2026-11": "2026-11-20", "2026-12": "2026-12-22", "2027-01": "2027-01-21" }
const CICLO_DIC = { start: "2026-11-21", end: "2026-12-22" }
const CICLO_ENE = { start: "2026-12-23", end: "2027-01-21" }
const DICIEMBRE = { start: "2026-12-01", end: "2026-12-31" }

function restriccionesPeriodo(cuotas: Cuota[], rango: PeriodRange, r: Resumen): string[] {
  let total = 0, proyectado = 0, facturadoAntes = 0, atrasadoAntes = 0
  for (const c of cuotas) {
    if (c.vence >= rango.start && c.vence <= rango.end) {
      total += c.pagado ?? c.nominal
      if (c.proyectada) proyectado += c.nominal
    } else if (c.vence < rango.start && c.pagado === undefined && !c.proyectada) {
      if (c.clase === "tarjeta") facturadoAntes += c.nominal
      else atrasadoAntes += c.nominal
    }
  }
  const errores: string[] = []
  if (r.total !== total) errores.push("el total suma solo las cuotas del período, por lo pagado o su valor")
  if (r.proyectado !== proyectado) errores.push("lo proyectado se informa aparte")
  if (r.facturadoAntes !== facturadoAntes) errores.push("la tarjeta de ciclos anteriores queda por conciliar")
  if (r.atrasadoAntes !== atrasadoAntes) errores.push("el préstamo impago de períodos anteriores está atrasado")
  return errores
}

const CASO: Cuota[] = [
  { deuda: "notebook", clase: "tarjeta", vence: "2026-12-22", nominal: 90_001 },
  { deuda: "notebook", clase: "tarjeta", vence: "2027-01-21", nominal: 60_003 },
  { deuda: "cama", clase: "tarjeta", vence: "2026-12-22", nominal: 10_000, pagado: 10_000 },
  { deuda: "cama", clase: "tarjeta", vence: "2027-01-21", nominal: 10_007 },
  { deuda: "arriendo", clase: "tarjeta", proyectada: true, vence: "2027-01-21", nominal: 76_000 },
  { deuda: "consumo", clase: "prestamo", vence: "2026-12-05", nominal: 250_000, pagado: 265_000 },
  { deuda: "consumo", clase: "prestamo", vence: "2027-01-05", nominal: 250_000 },
  { deuda: "estudios", clase: "prestamo", vence: "2026-12-10", nominal: 70_000, pagado: 78_000 },
  { deuda: "estudios", clase: "prestamo", vence: "2027-01-10", nominal: 70_000 },
  { deuda: "auto", clase: "prestamo", vence: "2026-12-15", nominal: 33_000 },
  { deuda: "auto", clase: "prestamo", vence: "2027-01-15", nominal: 33_000 },
]

test("Modelo · cada cuota cuenta en un solo período y lo anterior queda aparte", () => {
  const correcto = { total: 499_010, proyectado: 76_000, facturadoAntes: 90_001, atrasadoAntes: 33_000 }
  if (!isDeepStrictEqual(restriccionesPeriodo(CASO, CICLO_ENE, correcto), []))
    throw new Error("El modelo rechaza el ciclo de enero calculado a mano")
  if (!isDeepStrictEqual(
    restriccionesPeriodo(CASO, CICLO_ENE, { ...correcto, total: 476_001 }),
    ["el total suma solo las cuotas del período, por lo pagado o su valor"]
  )) throw new Error("El modelo acepta el total del ciclo anterior en el actual")
})

function restriccionesPlan(cuotas: Cuota[], rango: PeriodRange, p: { expected: number; done: number; pending: number }): string[] {
  const suma = (valor: (c: Cuota) => number) => cuotas
    .filter((c) => c.vence >= rango.start && c.vence <= rango.end)
    .reduce((s, c) => s + valor(c), 0)
  const errores: string[] = []
  if (p.expected !== suma((c) => c.nominal)) errores.push("lo esperado es el valor de cada cuota")
  if (p.done !== suma((c) => c.pagado ?? 0)) errores.push("lo hecho es lo que se pagó")
  if (p.pending !== suma((c) => c.pagado === undefined ? c.nominal : 0)) errores.push("lo pendiente es lo impago")
  return errores
}

test("Modelo · el asistente separa el valor esperado, lo pagado y lo pendiente", () => {
  if (!isDeepStrictEqual(restriccionesPlan(CASO, CICLO_DIC, { expected: 453_001, done: 353_000, pending: 123_001 }), []))
    throw new Error("El modelo rechaza el ciclo de diciembre calculado a mano")
  if (!isDeepStrictEqual(restriccionesPlan(CASO, CICLO_DIC, { expected: 453_001, done: 330_000, pending: 123_001 }), ["lo hecho es lo que se pagó"]))
    throw new Error("El modelo acepta el valor nominal como pagado")
})

type Cobro = { vence: string; monto: number; enCuotas?: boolean }

function restriccionesRecurrentes(cobros: Cobro[], rango: PeriodRange, r: { recurrente: number }): string[] {
  let dentro = 0
  for (const c of cobros) if (c.vence >= rango.start && c.vence <= rango.end && !c.enCuotas) dentro += c.monto
  return r.recurrente === dentro ? [] : ["por cobrar son los cobros del período que no pasaron a cuotas"]
}

const COBROS = [
  { vence: "2026-12-30", monto: 20_000 }, { vence: "2026-12-20", monto: 7_000 }, { vence: "2027-01-20", monto: 7_000 },
  { vence: "2027-01-10", monto: 400_000, enCuotas: true },
]

test("Modelo · un cobro recurrente cuenta en su período salvo que pase a cuotas", () => {
  if (!isDeepStrictEqual(restriccionesRecurrentes(COBROS, CICLO_ENE, { recurrente: 27_000 }), []))
    throw new Error("El modelo rechaza los cobros calculados a mano")
  if (!isDeepStrictEqual(restriccionesRecurrentes(COBROS, CICLO_ENE, { recurrente: 427_000 }), ["por cobrar son los cobros del período que no pasaron a cuotas"]))
    throw new Error("El modelo acepta reservar dos veces lo que pasó a cuotas")
})

const clp = (n: number) => Money.of(n, "CLP")
const dia = (s: string) => new Date(`${s}T00:00:00.000Z`)

function preparar(cuotas: Cuota[], mode: PeriodMode, recurrentes: RecurringTemplate[] = [], pagoEl?: string) {
  const pagos = cuotas.flatMap((c, i) => c.pagado === undefined || c.fuera ? [] : [{
    id: `pago-${i}`, userId: "u1", accountId: "a1", categoryId: "c1", date: dia(pagoEl ?? c.vence),
    description: c.deuda, amount: clp(c.pagado), direction: "debit", status: "confirmed",
    isInternal: false, externalId: null, installmentItemId: `cuota-${i}`,
  }])
  const planes = [...new Set(cuotas.map((c) => c.deuda))].map((deuda): InstallmentPlan => {
    const items = cuotas.flatMap((c, i) => c.deuda !== deuda ? [] : [{
      id: `cuota-${i}`, index: 0, dueDate: dia(c.vence), amount: clp(c.nominal),
      transactionId: c.pagado === undefined || c.fuera ? null : `pago-${i}`, paidOutsideApp: !!c.fuera,
    }]).map((item, i) => ({ ...item, index: i + 1 }))
    const { clase, proyectada = false } = cuotas.find((c) => c.deuda === deuda)!
    return {
      id: deuda, userId: "u1", kind: clase === "tarjeta" ? "card" : "loan", accountId: "a1",
      categoryId: "c1", sourceTransactionId: null, projected: proyectada, description: deuda,
      totalAmount: items.reduce((s, i) => s.add(i.amount), clp(0)), currency: "CLP",
      installmentsCount: items.length, startDate: items[0].dueDate, dayOfMonth: 22,
      tolerancePct: 10, completedAt: null, items,
    }
  })
  const vacio = { listByUser: async () => [] }
  return {
    accounts: vacio, banks: vacio, balanceBuckets: vacio, monthlyBudgets: vacio,
    categories: { listByUser: async () => [], listLimitsByUser: async () => [] },
    budgetPeriod: { get: async () => ({ mode, overrides: CIERRES }) },
    transactions: {
      listByUserPeriod: async (_: string, r: PeriodRange) => pagos.filter((p) => {
        const d = p.date.toISOString().slice(0, 10)
        return d >= r.start && d <= r.end
      }),
      findById: async (id: string) => pagos.find((p) => p.id === id) ?? null,
    },
    recurring: {
      listByUser: async () => recurrentes, listActiveByUser: async () => recurrentes,
      findPeriodTransaction: async () => null,
    },
    installments: { listByUser: async () => planes },
    exchangeRates: { clpPerUsdAt: async () => 900 },
  } as unknown as Parameters<typeof getPeriodCommitments>[0]
}

async function resumen(deps: ReturnType<typeof preparar>, hoy: string) {
  const r = await getPeriodCommitments(deps, "u1", hoy)
  const pesos = (xs: { currency: string; amount: number }[]) => xs.find((x) => x.currency === "CLP")?.amount ?? 0
  return {
    range: r.range,
    recurrente: pesos(r.recurringPending),
    total: pesos(r.installments),
    proyectado: pesos(r.projected),
    facturadoAntes: pesos(r.billedBefore),
    atrasadoAntes: pesos(r.overdueBefore),
  }
}

test("En el ciclo del 23 dic al 21 ene las cuotas suman las de ese ciclo y no las del anterior", async () => {
  const r = await resumen(preparar(CASO, "card_cycle"), "2026-12-28")
  assert.deepEqual(restriccionesPeriodo(CASO, CICLO_ENE, r), [])
  assert.deepEqual(r.range, CICLO_ENE)
  assert.equal(r.total, 499_010)
})

test("En el ciclo del 21 nov al 22 dic los préstamos cuentan por lo que se pagó", async () => {
  const r = await resumen(preparar(CASO, "card_cycle"), "2026-12-22")
  assert.deepEqual(restriccionesPeriodo(CASO, CICLO_DIC, r), [])
  assert.equal(r.total, 476_001)
  assert.equal(r.facturadoAntes, 0)
})

test("En modo débito el mismo 28 de diciembre se suma diciembre completo", async () => {
  const r = await resumen(preparar(CASO, "calendar"), "2026-12-28")
  assert.deepEqual(restriccionesPeriodo(CASO, DICIEMBRE, r), [])
  assert.deepEqual(r.range, DICIEMBRE)
  assert.equal(r.total, 476_001)
})

test("Cualquier combinación de cuotas, bordes y modos cumple el reparto por período", async () => {
  let semilla = 278
  const azar = (n: number) => (semilla = (semilla * 48271) % 2147483647) % n
  const fechas = ["2026-11-20", "2026-11-21", "2026-11-30", "2026-12-01", "2026-12-22", "2026-12-23",
    "2026-12-31", "2027-01-01", "2027-01-21", "2027-01-22"]
  for (let n = 0; n < 200; n++) {
    const cuotas = Array.from({ length: 1 + azar(8) }, (_, i): Cuota => {
      const clase = azar(2) ? "tarjeta" : "prestamo"
      const proyectada = clase === "tarjeta" && azar(3) === 0
      const nominal = 1 + azar(99_999)
      return { deuda: `d${i}`, clase, proyectada, vence: fechas[azar(fechas.length)], nominal,
        ...(proyectada ? {} : [{}, { pagado: nominal + azar(5_000) }, { pagado: nominal, fuera: true }][azar(3)]) }
    })
    for (const [mode, rango] of [["card_cycle", CICLO_ENE], ["calendar", DICIEMBRE]] as const)
      assert.deepEqual(
        restriccionesPeriodo(cuotas, rango, await resumen(preparar(cuotas, mode), "2026-12-28")),
        [], JSON.stringify({ mode, cuotas }))
  }
})

test("La cuota facturada sin conciliar no está atrasada; el préstamo impago sí", async () => {
  const deps = preparar(CASO, "card_cycle")
  const estados = async (hoy: string) => Object.fromEntries(
    (await listInstallmentsView(deps as never, "u1", dia(hoy))).map((p) => [p.id, p.items[0].status]))
  assert.deepEqual(await estados("2026-12-22"), {
    notebook: "upcoming", cama: "paid", arriendo: "upcoming", consumo: "paid", estudios: "paid", auto: "overdue",
  })
  const despues = await estados("2026-12-28")
  assert.equal(despues.notebook, "billed")
  assert.equal(despues.auto, "overdue")
  assert.equal((await estados("2027-01-25")).arriendo, "upcoming", "sin compra no hay factura")
})

test("El arriendo proyectado no es deuda y la cuota sin conciliar sigue debiéndose", async () => {
  const planes = await listInstallmentsView(preparar(CASO, "card_cycle") as never, "u1", dia("2026-12-28"))
  const debe = Object.fromEntries(planes.map((p) => [p.id, p.outstanding]))
  assert.deepEqual(debe, { notebook: 150_004, cama: 10_007, arriendo: 0, consumo: 235_000, estudios: 62_000, auto: 66_000 })
})

test("Al planificar cada ciclo, el asistente ve lo mismo que la app y lo pagado de cada préstamo", async () => {
  const deps = preparar(CASO, "card_cycle", [], "2027-01-28")
  const diciembre = await getPeriodPlan(deps, "u1", 2026, 12, "2027-01-28")
  const enero = await getPeriodPlan(deps, "u1", 2027, 1, "2027-01-28")
  const pesos = (p: typeof enero) => p.byCurrency.find((c) => c.currency === "CLP")!.installments
  assert.deepEqual(restriccionesPlan(CASO, CICLO_DIC, pesos(diciembre)), [])
  assert.deepEqual(restriccionesPlan(CASO, CICLO_ENE, pesos(enero)), [])
  const pagado = (p: typeof enero) => p.installments.find((i) => i.planId === "consumo")!.paidAmount
  assert.deepEqual([pagado(diciembre), pagado(enero)], [265_000, null])
})

test("Lo recurrente por cobrar usa el mismo ciclo y no repite el arriendo que pasó a cuotas", async () => {
  const base = {
    userId: "u1", accountId: "a1", categoryId: "c1", direction: "debit", currency: "CLP", tolerancePct: 0,
    periodicity: "monthly", startDate: dia("2026-12-01"), endDate: null, isActive: true, url: null,
  }
  const plantilla = (id: string, dayOfMonth: number, monto: number) =>
    ({ ...base, id, label: id, description: id, dayOfMonth, baseAmount: clp(monto) }) as RecurringTemplate
  const deps = preparar(CASO, "card_cycle", [plantilla("gimnasio", 30, 20_000), plantilla("luz", 20, 7_000),
    plantilla("alquiler", 10, 400_000)])
  const arriendo = (await deps.installments.listByUser("u1")).find((p) => p.id === "arriendo")!
  arriendo.projectedRecurringId = "alquiler"
  arriendo.projectedRecurringKey = "2027-01"
  const r = await resumen(deps, "2026-12-28")
  assert.deepEqual(restriccionesRecurrentes(COBROS, CICLO_ENE, r), [])
})

test("Una cuota en dólares se informa en dólares y no se suma a los pesos", async () => {
  const deps = preparar(CASO, "card_cycle")
  const plan = (await deps.installments.listByUser("u1")).find((p) => p.id === "auto")!
  plan.currency = "USD"
  plan.totalAmount = Money.of(100, "USD")
  plan.items.forEach((i) => { i.amount = Money.of(50, "USD") })
  const enPesos = CASO.filter((c) => c.deuda !== "auto")
  assert.deepEqual(restriccionesPeriodo(enPesos, CICLO_ENE, await resumen(deps, "2026-12-28")), [])
  const r = await getPeriodCommitments(deps, "u1", "2026-12-28")
  assert.deepEqual([r.installments, r.overdueBefore, r.debt], [
    [{ currency: "CLP", amount: 466_010 }, { currency: "USD", amount: 50 }],
    [{ currency: "USD", amount: 50 }],
    [{ currency: "CLP", amount: 457_011 }, { currency: "USD", amount: 100 }],
  ])
})
