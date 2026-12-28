import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"

import { Money } from "../../domain/finance/money.ts"
import type { Transaction } from "../../domain/finance/finance.domain.ts"
import { periodKeyFor, type RecurringTemplate } from "../../domain/finance/recurring.domain.ts"
import type { PeriodMode, PeriodRange } from "../../../shared/billing-cycle.ts"
import { recurringActionNote, recurringStatusLabel } from "../../../../lib/recurring-status.ts"
import { getPeriodCommitments, getPeriodPlan } from "./plan-period-use-case.ts"

type Cobro = { clave: string; vence: string; cobrado?: string; pendienteEl?: string }
type Estado = { total: number; paid: number; nextPending: string | null; lastCharge: string | null }

const CICLO_ENE = { start: "2026-12-23", end: "2027-01-21" }
const DICIEMBRE = { start: "2026-12-01", end: "2026-12-31" }
const CIERRES = { "2026-11": "2026-11-20", "2026-12": "2026-12-22", "2027-01": "2027-01-21" }
const dentro = (d: string, r: PeriodRange) => d >= r.start && d <= r.end

function restriccionesEstado(cobros: Cobro[], rango: PeriodRange, e: Estado): string[] {
  const tocan = cobros.filter((c) => dentro(c.pendienteEl ?? c.vence, rango))
  const cobrados = tocan.filter((c) => c.cobrado)
  const faltan = tocan.filter((c) => !c.cobrado).map((c) => c.pendienteEl ?? c.vence).sort()
  const errores: string[] = []
  if (e.total !== tocan.length) errores.push("cuenta solo los cobros del período")
  if (e.paid !== cobrados.length) errores.push("cobrado es el cobro de este período, no el de otro")
  if (e.nextPending !== (faltan[0] ?? null)) errores.push("lo pendiente es el primer cobro que falta")
  if (e.lastCharge !== (cobrados.map((c) => c.cobrado!).sort().at(-1) ?? null)) errores.push("la fecha es la del último cobro")
  return errores
}

const ENTEL: Cobro[] = [
  { clave: "2026-12", vence: "2026-12-05", cobrado: "2026-12-05" },
  { clave: "2027-01", vence: "2027-01-05" },
]

test("Modelo · el estado de una recurrente sale de los cobros del período", () => {
  if (!isDeepStrictEqual(restriccionesEstado(ENTEL, CICLO_ENE, { total: 1, paid: 0, nextPending: "2027-01-05", lastCharge: null }), []))
    throw new Error("El modelo rechaza el cobro de enero pendiente")
  if (!isDeepStrictEqual(restriccionesEstado(ENTEL, CICLO_ENE, { total: 1, paid: 1, nextPending: null, lastCharge: "2026-12-05" }), [
    "cobrado es el cobro de este período, no el de otro",
    "lo pendiente es el primer cobro que falta",
    "la fecha es la del último cobro",
  ])) throw new Error("El modelo acepta el cobro de diciembre como el de enero")
})

const dia = (s: string) => new Date(`${s}T00:00:00.000Z`)

function preparar(
  cobros: Cobro[], mode: PeriodMode,
  periodicity: RecurringTemplate["periodicity"] = "monthly", startDate = "2026-11-01"
) {
  const plantilla: RecurringTemplate = {
    id: "r1", userId: "u1", accountId: "a1", categoryId: "c1", label: "ENTEL HOGAR", description: "ENTEL HOGAR",
    direction: "debit", baseAmount: Money.of(25_990, "CLP"), currency: "CLP", tolerancePct: 10, periodicity,
    dayOfMonth: Number(cobros[0].vence.slice(8)), startDate: dia(startDate), endDate: null, isActive: true, url: null,
  }
  const txs = cobros.flatMap((c) => c.cobrado || c.pendienteEl ? [{
    id: `tx-${c.clave}`, userId: "u1", accountId: "a1", categoryId: "c1", date: dia(c.cobrado ?? c.pendienteEl!),
    description: "ENTEL HOGAR", amount: Money.of(25_990, "CLP"), direction: "debit",
    status: c.cobrado ? "confirmed" : "pending", isInternal: false, externalId: c.cobrado ? "banco" : null,
    recurringTemplateId: "r1", periodKey: c.clave,
  } as unknown as Transaction] : [])
  const vacio = { listByUser: async () => [] }
  return {
    accounts: vacio, banks: vacio, balanceBuckets: vacio, monthlyBudgets: vacio, installments: vacio,
    categories: { listByUser: async () => [], listLimitsByUser: async () => [] },
    budgetPeriod: { get: async () => ({ mode, overrides: CIERRES }) },
    transactions: {
      listByUserPeriod: async (_: string, r: PeriodRange) =>
        txs.filter((t) => dentro(t.date.toISOString().slice(0, 10), r)),
    },
    recurring: {
      listByUser: async () => [plantilla], listActiveByUser: async () => [plantilla],
      findPeriodTransaction: async (_: string, clave: string) => {
        const tx = txs.find((t) => t.periodKey === clave)
        return tx ? { ...tx, isManual: false } : null
      },
    },
    exchangeRates: { clpPerUsdAt: async () => 900 },
  } as unknown as Parameters<typeof getPeriodCommitments>[0]
}

async function estado(deps: ReturnType<typeof preparar>, hoy = "2026-12-28"): Promise<Estado> {
  const { recurring } = await getPeriodCommitments(deps, "u1", hoy)
  return recurring.r1 ?? { total: 0, paid: 0, nextPending: null, lastCharge: null }
}
const texto = (e: Estado, range: PeriodRange, periodo: string) => {
  const { paid, text } = recurringStatusLabel(e, range, periodo, "2026-12-28")
  return { paid, text: text.replaceAll("\u00a0", " ") }
}

test("Entel cobrado el 5 de diciembre queda pendiente para el 5 de enero en el ciclo del 23 dic al 21 ene", async () => {
  const deps = preparar(ENTEL, "card_cycle")
  const e = await estado(deps)
  assert.deepEqual(restriccionesEstado(ENTEL, CICLO_ENE, e), [])
  assert.deepEqual(texto(e, CICLO_ENE, "este ciclo"), { paid: false, text: "Pendiente · 5 ene" })
  const plan = await getPeriodPlan(deps, "u1", 2027, 1, "2026-12-28")
  assert.deepEqual(plan.recurring.map((r) => [r.date, r.status]), [["2027-01-05", "esperado"]])
})

test("En modo débito el mismo Entel está cobrado en diciembre", async () => {
  const e = await estado(preparar(ENTEL, "calendar"))
  assert.deepEqual(restriccionesEstado(ENTEL, DICIEMBRE, e), [])
  assert.deepEqual(texto(e, DICIEMBRE, "este mes"), { paid: true, text: "Cobrado este mes" })
})

test("En el ciclo del 21 nov al 22 dic Entel está cobrado", async () => {
  const e = await estado(preparar(ENTEL, "card_cycle"), "2026-12-22")
  assert.deepEqual(restriccionesEstado(ENTEL, { start: "2026-11-21", end: "2026-12-22" }, e), [])
})

test("Railway cobrado el 26 de diciembre está cobrado dentro del ciclo", async () => {
  const cobros = [{ clave: "2026-12", vence: "2026-12-26", cobrado: "2026-12-26" }]
  const e = await estado(preparar(cobros, "card_cycle"))
  assert.deepEqual(restriccionesEstado(cobros, CICLO_ENE, e), [])
  assert.deepEqual(texto(e, CICLO_ENE, "este ciclo"), { paid: true, text: "Cobrado este ciclo" })
})

test("Un cobro anual de otro mes no aparece cobrado en este ciclo", async () => {
  const cobros = [{ clave: "2026", vence: "2026-03-10", cobrado: "2026-03-10" }]
  const e = await estado(preparar(cobros, "card_cycle", "yearly", "2025-03-10"))
  assert.deepEqual(restriccionesEstado(cobros, CICLO_ENE, e), [])
  assert.deepEqual(texto(e, CICLO_ENE, "este ciclo"), { paid: false, text: "Sin cobro este ciclo" })
})

test("Un vencimiento del ciclo anterior cobrado tarde no cuenta para este, igual que en el plan", async () => {
  const cobros = [{ clave: "2026", vence: "2026-12-20", cobrado: "2026-12-24" }]
  const deps = preparar(cobros, "card_cycle", "yearly", "2025-12-20")
  assert.deepEqual(restriccionesEstado(cobros, CICLO_ENE, await estado(deps)), [])
  assert.deepEqual((await getPeriodPlan(deps, "u1", 2027, 1, "2026-12-28")).recurring, [])
})

test("Un cobro del ciclo que el banco adelantó dice su fecha", async () => {
  const cobros = [{ clave: "2026-12", vence: "2026-12-23", cobrado: "2026-12-21" }]
  const e = await estado(preparar(cobros, "card_cycle"))
  assert.deepEqual(restriccionesEstado(cobros, CICLO_ENE, e), [])
  assert.deepEqual(texto(e, CICLO_ENE, "este ciclo"), { paid: true, text: "Cobrado el 21 dic" })
})

test("Con varios cobros en el período se dice cuántos van y cuál falta", async () => {
  const quincena = (vence: string) => periodKeyFor({ periodicity: "biweekly", startDate: dia("2026-12-01") } as RecurringTemplate, dia(vence))
  const cobros = [
    { clave: quincena("2026-12-15"), vence: "2026-12-15", cobrado: "2026-12-15" },
    { clave: quincena("2026-12-29"), vence: "2026-12-29", cobrado: "2026-12-28" },
    { clave: quincena("2027-01-12"), vence: "2027-01-12" },
  ]
  const e = await estado(preparar(cobros, "card_cycle", "biweekly", "2026-12-01"))
  assert.deepEqual(restriccionesEstado(cobros, CICLO_ENE, e), [])
  assert.deepEqual([
    texto(e, CICLO_ENE, "este ciclo").text,
    texto({ total: 2, paid: 0, nextPending: "2026-12-29", lastCharge: null }, CICLO_ENE, "este ciclo").text,
    texto({ total: 2, paid: 0, nextPending: "2026-12-28", lastCharge: null }, CICLO_ENE, "este ciclo").text,
    texto({ total: 2, paid: 2, nextPending: null, lastCharge: "2027-01-12" }, CICLO_ENE, "este ciclo").text,
  ], ["1 de 2 cobrados · 12 ene", "2 pendientes · mañana", "2 pendientes · hoy", "2 cobrados este ciclo"])
})

test("Cualquier día de cobro, pago o reserva da el estado del período en ambos modos", async () => {
  let semilla = 282
  const azar = (n: number) => (semilla = (semilla * 48271) % 2147483647) % n
  for (let n = 0; n < 300; n++) {
    const d = String(1 + azar(28)).padStart(2, "0")
    const corrido = (fecha: string, dias: number) => {
      const x = dia(fecha)
      x.setUTCDate(x.getUTCDate() + dias)
      return x.toISOString().slice(0, 10)
    }
    const cobros = ["2026-11", "2026-12", "2027-01"].map((clave): Cobro => {
      const vence = `${clave}-${d}`
      return { clave, vence, ...(azar(2) ? { cobrado: corrido(vence, azar(8) - 3) } : {}) }
    })
    for (const [mode, rango, year, month] of [["card_cycle", CICLO_ENE, 2027, 1], ["calendar", DICIEMBRE, 2026, 12]] as const) {
      const deps = preparar(cobros, mode)
      const e = await estado(deps)
      assert.deepEqual(restriccionesEstado(cobros, rango, e), [], JSON.stringify({ mode, cobros }))
      const plan = await getPeriodPlan(deps, "u1", year, month, "2026-12-28")
      const { recurringPending } = await getPeriodCommitments(deps, "u1", "2026-12-28")
      assert.deepEqual([e.total, e.paid, e.nextPending !== null], [
        plan.recurring.length, plan.recurring.filter((r) => r.status === "pagado").length, recurringPending.length > 0,
      ], JSON.stringify({ mode, cobros }))
    }
  }
})

test("Un pendiente con la fecha antigua sigue contando en su ciclo tras cambiar el día de cobro", async () => {
  const cobros = [{ clave: "2026-12", vence: "2026-12-05", pendienteEl: "2026-12-26" }]
  const deps = preparar(cobros, "card_cycle", "yearly", "2026-12-05")
  const e = await estado(deps)
  assert.deepEqual(restriccionesEstado(cobros, CICLO_ENE, e), [])
})

test("El detalle dice sobre qué cobro actúan sus botones cuando no es el que muestra", async () => {
  assert.deepEqual(restriccionesEstado(ENTEL, CICLO_ENE, await estado(preparar(ENTEL, "card_cycle"))), [])
  const nota = (dia: string, pagado: boolean, aMano: boolean, e: Estado) => recurringActionNote(
    { currentExecution: `${dia}T00:00:00.000Z`, currentPeriodPaid: pagado, currentPeriodPaidManually: aMano }, e, CICLO_ENE, "Pendiente"
  ).replaceAll("\u00a0", " ")
  const falta = (nextPending: string): Estado => ({ total: 1, paid: 0, nextPending, lastCharge: null })
  assert.deepEqual([
    nota("2027-01-25", false, false, falta("2026-12-25")),
    nota("2026-12-05", true, true, falta("2027-01-05")),
    nota("2026-12-05", true, false, falta("2027-01-05")),
    nota("2026-12-30", false, false, falta("2026-12-30")),
    nota("2026-12-05", true, true, { total: 1, paid: 1, nextPending: null, lastCharge: "2026-12-28" }),
  ], [
    "Pendiente. Las acciones son para el cobro del 25 ene.",
    "Pendiente. Las acciones son para el cobro del 5 dic.",
    "Pendiente",
    "Pendiente",
    "Pendiente. Las acciones son para el cobro del 5 dic.",
  ])
})
