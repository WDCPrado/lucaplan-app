// Corre con: node --test arch/v1/domain/finance/recurring.test.ts
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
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
  rankTemplatesFor,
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

// Base y cobro en la misma unidad mínima, pesos CLP o centavos USD.
function formulaAdmiteMonto(cobro: number, base: number, porcentaje: number) {
  return Math.abs(cobro - base) * 100 <= base * porcentaje
}

test("Fórmula · el cargo puede diferir de la base hasta el porcentaje inclusive", () => {
  const inferior = formulaAdmiteMonto(315_000, 350_000, 10)
  if (inferior !== true)
    throw new Error(`315.000 CLP están justo un 10 % bajo 350.000, esperaba true y dio ${inferior}`)
  const superior = formulaAdmiteMonto(385_000, 350_000, 10)
  if (superior !== true)
    throw new Error(`385.000 CLP están justo un 10 % sobre 350.000, esperaba true y dio ${superior}`)
  const fuera = formulaAdmiteMonto(385_001, 350_000, 10)
  if (fuera !== false)
    throw new Error(`385.001 CLP exceden el límite por un peso, esperaba false y dio ${fuera}`)
})

test("otra glosa se puede proponer solo dentro de los bordes de fecha y monto del período elegido", () => {
  const posible = (fecha: string, monto: number) => isPossibleRecurringPayment(
    { ...transferencia, date: new Date(fecha), amount: Money.of(monto, "CLP") },
    template(),
    "2026-08",
    new Date("2026-08-20")
  )
  for (const [fecha, monto] of [
    ["2026-07-26", 315_000],
    ["2026-08-15", 385_000],
    ["2026-08-05", 314_999],
    ["2026-08-05", 385_001],
  ] as const) {
    const esperado = formulaAdmiteMonto(monto, 350_000, 10)
    const real = posible(fecha, monto)
    assert.equal(real, esperado, `${fecha}, ${monto} CLP con base 350.000 al 10 %`)
  }
  assert.equal(posible("2026-07-25", 350_000), false)
  assert.equal(posible("2026-08-16", 350_000), false)
  assert.equal(posible("2026-09-05", 350_000), false)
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

function formulaLimite(base: number, porcentaje: number, extremo: "min" | "max") {
  // El mínimo se redondea hacia arriba y el máximo hacia abajo, en pesos o centavos.
  const factor = extremo === "min" ? 100 - porcentaje : 100 + porcentaje
  const centesimas = BigInt(base) * BigInt(factor)
  return (centesimas + BigInt(extremo === "min" ? 99 : 0)) / BigInt(100)
}

test("Fórmula · el rango incluye desde el primer peso o centavo admisible hasta el último", () => {
  const minimo = formulaLimite(501, 61, "min")
  if (minimo !== BigInt(196))
    throw new Error(`El 39 % de 501 son 195,39 centavos USD, esperaba 196 y dio ${minimo}`)
  const maximo = formulaLimite(501, 61, "max")
  if (maximo !== BigInt(806))
    throw new Error(`El 161 % de 501 son 806,61 centavos USD, esperaba 806 y dio ${maximo}`)
  const exacto = formulaLimite(350_000, 10, "max")
  if (exacto !== BigInt(385_000))
    throw new Error(`El 110 % de 350.000 CLP debía dar 385.000 y dio ${exacto}`)
})

test("rango de tolerancia: ±10% del monto base", () => {
  for (const extremo of ["min", "max"] as const) {
    const esperado = formulaLimite(350_000, 10, extremo)
    const real = toleranceRange(template())
    assert.equal(real[extremo].minor, esperado, `350.000 CLP al 10 %, límite ${extremo}`)
    assert.equal(real[extremo].toMajor(), Number(esperado))
  }
})

function formulaTolerancia(porcentaje: number) {
  return porcentaje >= 0 && porcentaje <= 100 && porcentaje % 1 === 0
}

test("Fórmula · la tolerancia se expresa en puntos porcentuales enteros de 0 a 100", () => {
  const maxima = formulaTolerancia(100)
  if (maxima !== true)
    throw new Error(`Una tolerancia del 100 % es válida, dio ${maxima}`)
  const fraccion = formulaTolerancia(41.5)
  if (fraccion !== false)
    throw new Error(`Una tolerancia del 41,5 % no es entera, dio ${fraccion}`)
  const exceso = formulaTolerancia(101)
  if (exceso !== false)
    throw new Error(`Una tolerancia del 101 % supera el máximo, dio ${exceso}`)
})

test("tolerancia personalizada: acepta enteros de 0 a 100, incluso fuera del slider", () => {
  for (const porcentaje of [0, 37, 61, 100, -1, 41.5, 101, NaN]) {
    const esperado = formulaTolerancia(porcentaje)
    const real = isValidTolerance(porcentaje)
    assert.equal(real, esperado, `tolerancia de ${porcentaje} %`)
  }
})

test("una recurrente de 5100 al 61% reconoce un cobro de 8200", () => {
  const recurring = template({ baseAmount: Money.of(5100, "CLP"), tolerancePct: 61 })
  for (const extremo of ["min", "max"] as const) {
    const esperado = formulaLimite(5100, 61, extremo)
    const real = toleranceRange(recurring)
    assert.equal(real[extremo].minor, esperado, `5100 CLP al 61 %, límite ${extremo}`)
    assert.equal(real[extremo].toMajor(), Number(esperado))
  }
  for (const tolerancePct of [61, 50]) {
    const esperado = formulaAdmiteMonto(8200, 5100, tolerancePct)
    const real = matchesTemplate(movement(8200), { ...recurring, tolerancePct })
    assert.equal(real, esperado, `8200 CLP con base 5100 al ${tolerancePct} %`)
  }
})

test("el rango personalizado en USD conserva los centavos", () => {
  const recurrente = { baseAmount: Money.of(5.01, "USD"), tolerancePct: 61 }
  for (const extremo of ["min", "max"] as const) {
    const esperado = formulaLimite(501, 61, extremo)
    const real = toleranceRange(recurrente)
    assert.equal(real[extremo].minor, esperado, `5,01 USD al 61 %, límite ${extremo} en centavos`)
    assert.equal(real[extremo].toDecimalString(), extremo === "min" ? "1.96" : "8.06")
  }
})

test("match: monto dentro del rango y texto normalizado igual", () => {
  const esperado = formulaAdmiteMonto(362_000, 350_000, 10)
  const real = matchesTemplate(movement(362_000), template())
  assert.equal(real, esperado, "362.000 CLP con base 350.000 al 10 %")
})

test("match: monto fuera del rango no matchea", () => {
  const esperado = formulaAdmiteMonto(500_000, 350_000, 10)
  const real = matchesTemplate(movement(500_000), template())
  assert.equal(real, esperado, "500.000 CLP con base 350.000 al 10 %")
})

test("match: los bordes del rango entran", () => {
  for (const monto of [315_000, 385_000, 314_999, 385_001]) {
    const esperado = formulaAdmiteMonto(monto, 350_000, 10)
    const real = matchesTemplate(movement(monto), template())
    assert.equal(real, esperado, `${monto} CLP con base 350.000 al 10 %`)
  }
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

type OpcionClp = { id: string; base: number; porcentaje: number }

// Misma glosa, moneda y dirección. Una mejor candidata no puede quedar detrás
// de otra peor. Cuando ambos criterios empatan, cualquier orden es válido.
function restriccionesOrden(cobro: number, opciones: OpcionClp[], orden: string[]) {
  const candidatas = opciones.filter(({ base, porcentaje }) =>
    formulaAdmiteMonto(cobro, base, porcentaje)
  )
  const ids = candidatas.map((opcion) => opcion.id)
  if (orden.length !== ids.length || ids.some((id) => !orden.includes(id)))
    return ["Faltan o sobran recurrentes para el cobro"]

  const margen = ({ base, porcentaje }: OpcionClp) =>
    formulaLimite(base, porcentaje, "max") - BigInt(base)
  const distancia = ({ base }: OpcionClp) => Math.abs(base - cobro)
  for (const a of candidatas) {
    for (const b of candidatas) {
      if (orden.indexOf(a.id) >= orden.indexOf(b.id)) continue
      if (margen(a) > margen(b)) return ["Se adelantó una recurrente de rango más amplio"]
      if (margen(a) === margen(b) && distancia(a) > distancia(b))
        return ["Se adelantó la base más lejana en un empate de rangos"]
    }
  }
  return []
}

test("Modelo · entre los rangos que incluyen el cargo gana el más estrecho y después la base más cercana", () => {
  const opciones = [
    { id: "amplia", base: 1000, porcentaje: 10 },
    { id: "precisa", base: 1000, porcentaje: 5 },
  ]
  const ambas = restriccionesOrden(1050, opciones, ["precisa", "amplia"])
  if (!isDeepStrictEqual(ambas, [])) throw new Error(ambas.join(", "))
  const unica = restriccionesOrden(1051, opciones, ["amplia"])
  if (!isDeepStrictEqual(unica, [])) throw new Error(unica.join(", "))
  const ninguna = restriccionesOrden(1101, opciones, [])
  if (!isDeepStrictEqual(ninguna, [])) throw new Error(ninguna.join(", "))
  const invertido = restriccionesOrden(1050, opciones, ["amplia", "precisa"])
  if (!isDeepStrictEqual(invertido, ["Se adelantó una recurrente de rango más amplio"]))
    throw new Error(`Se invirtió la prioridad y el modelo devolvió ${JSON.stringify(invertido)}`)

  // 5 % de 1009 son 50,45 pesos. Ambos rangos admiten 50 pesos a cada lado.
  const iguales = [opciones[1], { id: "cercana", base: 1009, porcentaje: 5 }]
  const empate = restriccionesOrden(1008, iguales, ["precisa", "cercana"])
  if (!isDeepStrictEqual(empate, ["Se adelantó la base más lejana en un empate de rangos"]))
    throw new Error(`El desempate incorrecto dio ${JSON.stringify(empate)}`)
})

function plantillaClp({ id, base, porcentaje }: OpcionClp) {
  return template({ id, baseAmount: Money.of(base, "CLP"), tolerancePct: porcentaje })
}

function elegida(cobro: number, opciones: OpcionClp[]) {
  return pickTemplateFor(movement(cobro), opciones.map(plantillaClp))?.id ?? null
}

test("Un cobro de $1.008 prefiere la base de $1.009 a la de $1.000 si ambas admiten $50 de diferencia", () => {
  const opciones = [
    { id: "primera", base: 1000, porcentaje: 5 },
    { id: "cercana", base: 1009, porcentaje: 5 },
  ]
  assert.equal(elegida(1008, opciones), "cercana")
})

test("Prima el rango más estrecho en pesos aunque el porcentaje sea mayor y la base esté más lejos", () => {
  const opciones = [
    { id: "cien", base: 1_000, porcentaje: 10 },
    { id: "cientoTres", base: 1_150, porcentaje: 9 },
  ]
  for (const lista of [opciones, [...opciones].reverse()]) {
    assert.equal(elegida(1_090, lista), "cien")
  }
})

test("Cada alternativa para un cargo respeta los bordes y la prioridad aunque cambie el orden de entrada", () => {
  const opciones = [
    { id: "amplia", base: 1000, porcentaje: 10 },
    { id: "precisa", base: 1000, porcentaje: 5 },
    { id: "vecina", base: 1009, porcentaje: 5 },
    { id: "exacta", base: 1003, porcentaje: 0 },
  ]
  for (const lista of [opciones, [...opciones].reverse()]) {
    const plantillas = lista.map(plantillaClp)
    for (let cobro = 899; cobro <= 1101; cobro++) {
      const orden = rankTemplatesFor(movement(cobro), plantillas).map((t) => t.id)
      const caso = JSON.stringify({ cobro, lista, orden })
      assert.deepEqual(restriccionesOrden(cobro, lista, orden), [], caso)
      assert.equal(elegida(cobro, lista), orden[0] ?? null, caso)
    }
  }
})

test("mismo comercio, dos plantillas: gana la del rango del monto", () => {
  const opciones = [
    { id: "arriendo", base: 350_000, porcentaje: 10 },
    { id: "gastoComun", base: 90_000, porcentaje: 10 },
  ]
  assert.equal(elegida(92_000, opciones), "gastoComun")
})

test("empate de rangos: gana la de rango más estrecho", () => {
  const opciones = [
    { id: "ancha", base: 350_000, porcentaje: 30 },
    { id: "estrecha", base: 350_000, porcentaje: 5 },
  ]
  assert.equal(elegida(352_000, opciones), "estrecha")
})

test("sin candidatas devuelve null", () => {
  const opciones = [{ id: "t1", base: 350_000, porcentaje: 10 }]
  const real = pickTemplateFor(movement(9_999), opciones.map(plantillaClp))
  assert.equal(real, null, "9999 CLP con base 350.000 al 10 %")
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
