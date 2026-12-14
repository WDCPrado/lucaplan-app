// Corre con: node --test arch/v1/domain/finance/recurring.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { Money } from "./money.ts"
import type { Transaction } from "./finance.domain.ts"
import {
  executionDateFor,
  isPossibleRecurringPayment,
  isValidTolerance,
  matchesTemplate,
  periodKeyFor,
  pickTemplateFor,
  toleranceRange,
  type RecurringTemplate,
  canReactivate,
  hasEnded,
  periodIsWithinValidity,
} from "./recurring.domain.ts"

const template = (over: Partial<RecurringTemplate> = {}): RecurringTemplate => ({
  id: "t1",
  userId: "u1",
  accountId: "acc1",
  categoryId: "c1",
  label: "Arriendo depto",
  description: "ARRIENDO DEPTO",
  direction: "debit",
  baseAmount: Money.of(350_000, "CLP"),
  currency: "CLP",
  tolerancePct: 10,
  periodicity: "monthly",
  dayOfMonth: 5,
  startDate: new Date(2026, 6, 5),
  endDate: null,
  isActive: true,
  url: null,
  ...over,
})

const movement = (amount: number, description = "Arriendo Depto 07/26") => ({
  description,
  amount: Money.of(amount, "CLP"),
  direction: "debit" as const,
})

const transferencia: Transaction = {
  ...movement(350_000, "Transferencia a inmobiliaria"),
  id: "cargo",
  userId: "u1",
  accountId: "acc1",
  categoryId: "c1",
  date: new Date("2026-08-05"),
  origin: "statement",
  externalId: null,
  isInternal: false,
  status: "confirmed",
}

test("otra glosa se puede proponer solo dentro de los bordes de fecha y monto del período elegido", () => {
  const posible = (fecha: string, monto: number) => isPossibleRecurringPayment(
    { ...transferencia, date: new Date(fecha), amount: Money.of(monto, "CLP") },
    template(),
    "2026-08",
    new Date("2026-08-20")
  )
  assert.equal(posible("2026-07-26", 315_000), true)
  assert.equal(posible("2026-08-15", 385_000), true)
  assert.equal(posible("2026-07-25", 350_000), false)
  assert.equal(posible("2026-08-16", 350_000), false)
  assert.equal(posible("2026-09-05", 350_000), false)
  assert.equal(posible("2026-08-05", 314_999), false)
  assert.equal(posible("2026-08-05", 385_001), false)
})

test("el pago con otra glosa excluye texto equivalente, planificadas, abonos y movimientos ajenos", () => {
  const posible = (tx: Partial<Transaction>, recurrente: Partial<RecurringTemplate> = {}) =>
    isPossibleRecurringPayment({ ...transferencia, ...tx }, template(recurrente), "2026-08", new Date("2026-08-12"))
  assert.equal(posible({ description: "Arriendo Depto 08/26" }), false)
  assert.equal(posible({}, { description: "" }), false)
  assert.equal(posible({}, { isActive: false }), false)
  assert.equal(posible({}, { endDate: new Date("2026-08-04") }), false)
  assert.equal(posible({ userId: "u2" }), false)
  assert.equal(posible({ direction: "credit" }, { direction: "credit" }), false)
  assert.equal(posible({ amount: Money.of(350_000, "USD") }), false)
})

test("otra glosa admite el día de hoy, excluye mañana y deja de ofrecerse tras el fin de la recurrente", () => {
  const hoy = new Date("2026-08-05")
  assert.equal(isPossibleRecurringPayment(transferencia, template(), "2026-08", hoy), true)
  assert.equal(isPossibleRecurringPayment(transferencia, template(), "2026-08", new Date("2026-08-04")), false)
  assert.equal(isPossibleRecurringPayment(transferencia, template({ endDate: hoy }), "2026-08", new Date("2026-08-06")), false)
})

test("rango de tolerancia: ±10% del monto base", () => {
  const { min, max } = toleranceRange(template())
  assert.equal(min.toMajor(), 315_000)
  assert.equal(max.toMajor(), 385_000)
})

test("tolerancia personalizada: acepta enteros de 0 a 100, incluso fuera del slider", () => {
  for (const valid of [0, 37, 61, 100]) {
    assert.equal(isValidTolerance(valid), true)
  }
  for (const invalid of [-1, 41.5, 101, NaN]) {
    assert.equal(isValidTolerance(invalid), false)
  }
})

test("una recurrente de 5100 al 61% reconoce un cobro de 8200", () => {
  const recurring = template({ baseAmount: Money.of(5100, "CLP"), tolerancePct: 61 })
  const { min, max } = toleranceRange(recurring)
  assert.equal(min.toMajor(), 1989)
  assert.equal(max.toMajor(), 8211)
  assert.equal(matchesTemplate(movement(8200), recurring), true)
  assert.equal(matchesTemplate(movement(8200), { ...recurring, tolerancePct: 50 }), false)
})

test("el rango personalizado en USD conserva los centavos", () => {
  const { min, max } = toleranceRange({ baseAmount: Money.of(5.01, "USD"), tolerancePct: 61 })
  assert.equal(min.toDecimalString(), "1.96")
  assert.equal(max.toDecimalString(), "8.06")
})

test("match: monto dentro del rango y texto normalizado igual", () => {
  assert.equal(matchesTemplate(movement(362_000), template()), true)
})

test("match: monto fuera del rango no matchea", () => {
  assert.equal(matchesTemplate(movement(500_000), template()), false)
})

test("match: los bordes del rango entran", () => {
  assert.equal(matchesTemplate(movement(315_000), template()), true)
  assert.equal(matchesTemplate(movement(385_000), template()), true)
  assert.equal(matchesTemplate(movement(314_999), template()), false)
})

test("match: otra descripción no matchea aunque el monto calce", () => {
  assert.equal(
    matchesTemplate(movement(350_000, "Supermercado Lider"), template()),
    false
  )
})

test("match: dirección distinta no matchea (reembolso del mismo comercio)", () => {
  const credit = { ...movement(350_000), direction: "credit" as const }
  assert.equal(matchesTemplate(credit, template()), false)
})

test("match: plantilla inactiva nunca matchea", () => {
  assert.equal(matchesTemplate(movement(350_000), template({ isActive: false })), false)
})

test("mismo comercio, dos plantillas: gana la del rango del monto", () => {
  const arriendo = template({ id: "arriendo" })
  const gastoComun = template({
    id: "gastoComun",
    baseAmount: Money.of(90_000, "CLP"),
  })
  const elegida = pickTemplateFor(movement(92_000), [arriendo, gastoComun])
  assert.equal(elegida?.id, "gastoComun")
})

test("empate de rangos: gana la de rango más estrecho", () => {
  const ancha = template({ id: "ancha", tolerancePct: 30 })
  const estrecha = template({ id: "estrecha", tolerancePct: 5 })
  const elegida = pickTemplateFor(movement(352_000), [ancha, estrecha])
  assert.equal(elegida?.id, "estrecha")
})

test("sin candidatas devuelve null", () => {
  assert.equal(pickTemplateFor(movement(9_999), [template()]), null)
})

test("periodKey mensual, anual y quincenal", () => {
  assert.equal(periodKeyFor(template(), new Date(2026, 7, 14)), "2026-08")
  assert.equal(
    periodKeyFor(template({ periodicity: "yearly" }), new Date(2026, 7, 14)),
    "2026"
  )
  const quincenal = template({
    periodicity: "biweekly",
    startDate: new Date(2026, 6, 1),
  })
  assert.equal(periodKeyFor(quincenal, new Date(2026, 6, 1)), "2026-Q00")
  assert.equal(periodKeyFor(quincenal, new Date(2026, 6, 14)), "2026-Q00")
  assert.equal(periodKeyFor(quincenal, new Date(2026, 6, 15)), "2026-Q01")
  assert.equal(periodKeyFor(quincenal, new Date(2026, 6, 29)), "2026-Q02")
})

test("día 31 en un mes de 30 cae al último día", () => {
  const t = template({ dayOfMonth: 31 })
  const d = executionDateFor(t, "2026-09")
  assert.equal(d.getUTCMonth() + 1, 9)
  assert.equal(d.getUTCDate(), 30)
})

test("día 31 en febrero cae al 28", () => {
  const d = executionDateFor(template({ dayOfMonth: 31 }), "2027-02")
  assert.equal(d.getUTCDate(), 28)
})

test("fecha de ejecución quincenal avanza de a 14 días", () => {
  const quincenal = template({
    periodicity: "biweekly",
    startDate: new Date(2026, 6, 1),
  })
  assert.equal(executionDateFor(quincenal, "2026-Q02").getUTCDate(), 29)
})

// --- fecha de fin (WDC-31) ---

test("sin fecha de fin la plantilla nunca termina", () => {
  const t = template({ endDate: null })
  assert.equal(hasEnded(t, new Date(2099, 0, 1)), false)
})

test("el día de fin sigue siendo vigente: ese período es el último cobro", () => {
  const t = template({ endDate: new Date(2026, 8, 5) }) // 5 de septiembre
  assert.equal(hasEnded(t, new Date(2026, 8, 5)), false)
  assert.equal(hasEnded(t, new Date(2026, 8, 6)), true)
})

test("el período cuyo cobro cae después del fin no se abre", () => {
  const t = template({ dayOfMonth: 5, endDate: new Date(2026, 8, 5) })
  // Septiembre cobra el día 5: entra justo. Octubre cobraría el 5/10: fuera.
  assert.equal(
    periodIsWithinValidity(t, executionDateFor(t, "2026-09")),
    true
  )
  assert.equal(
    periodIsWithinValidity(t, executionDateFor(t, "2026-10")),
    false
  )
})

test("un período anterior al inicio tampoco se abre", () => {
  const t = template({ startDate: new Date(2026, 6, 5), dayOfMonth: 5 })
  assert.equal(periodIsWithinValidity(t, executionDateFor(t, "2026-06")), false)
  assert.equal(periodIsWithinValidity(t, executionDateFor(t, "2026-07")), true)
})

test("terminada no puede reactivarse hasta correr la fecha de fin", () => {
  const t = template({ endDate: new Date(2026, 8, 5) })
  assert.equal(canReactivate(t, new Date(2026, 8, 20)), false)
  // El usuario corre el fin a diciembre: vuelve a poder activarse.
  assert.equal(
    canReactivate({ ...t, endDate: new Date(2026, 11, 5) }, new Date(2026, 8, 20)),
    true
  )
})
