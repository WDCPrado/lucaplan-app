import test from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import {
  movementFinancialContext,
  type MovementContextInput,
} from "./movement-financial-context.ts"

const input: MovementContextInput = {
  amount: 10000,
  currency: "CLP",
  direction: "debit",
  status: "confirmed",
  isInternal: false,
  accountType: "credit_card",
  externalId: "fake-email-reference",
  categoryType: "expense",
  categoryLimit: 50000,
  bucket: null,
  clpPerUsd: null,
}

// Variables: pertenencia al tope y efecto en caja. Tabla de clases, sin objetivo.
// Este contexto describe el tope de la categoría; el gasto global también incluye los sin tope.
type Contexto = ReturnType<typeof movementFinancialContext>
type ContextoVerificable = Pick<Contexto, "countsInBudget" | "affectsCash"> & {
  financialContext: {
    recordedAmount: Contexto["financialContext"]["recordedAmount"]
    budget: Pick<Contexto["financialContext"]["budget"], "includedInExpensePlan">
    reconciliation: Pick<Contexto["financialContext"]["reconciliation"], "bankSettlementVerified">
    recordedImpact: Pick<Contexto["financialContext"]["recordedImpact"], "bucketConflict" | "debtDirection">
  }
}

function restriccionesContexto(entrada: MovementContextInput, salida: ContextoVerificable) {
  const errores: string[] = []
  const excluido = entrada.status !== "confirmed" || entrada.isInternal || entrada.direction !== "debit"
    || entrada.categoryType !== "expense" || entrada.categoryLimit <= 0
  if (salida.countsInBudget === excluido) errores.push("Solo el cargo confirmado externo de gasto con tope pertenece al tope")
  const caja = entrada.accountType === "checking" && entrada.status === "confirmed"
  if (salida.affectsCash !== caja) errores.push("Solo la cuenta corriente confirmada afecta caja")
  const registro = salida.financialContext
  if (registro.recordedAmount.amount !== entrada.amount || registro.recordedAmount.currency !== entrada.currency)
    errores.push("El equivalente no modifica el importe ni la moneda registrados")
  if (registro.reconciliation.bankSettlementVerified !== null) errores.push("El registro no prueba liquidación bancaria")
  const tarjetaConfirmada = entrada.accountType === "credit_card" && entrada.status === "confirmed"
  const deuda = tarjetaConfirmada ? (entrada.direction === "debit" ? "increase" : "decrease") : null
  if (registro.recordedImpact.debtDirection !== deuda) errores.push("La compra aumenta deuda de tarjeta y el abono la disminuye solo al confirmar")
  if (registro.budget.includedInExpensePlan !== !excluido) errores.push("El detalle y la pertenencia al tope coinciden")
  const cupos: Record<string, string> = { CLP: "credit_national", USD: "credit_international" }
  const conflicto = entrada.bucket !== null && (entrada.bucket.currency !== entrada.currency
    || (entrada.accountType === "credit_card" && entrada.bucket.kind !== cupos[entrada.currency]))
  if (registro.recordedImpact.bucketConflict !== conflicto) errores.push("Solo se informa conflicto cuando moneda o tipo de cupo son incompatibles")
  return errores
}

test("Modelo · pertenencia al tope, caja y moneda registrada", () => {
  const manual = { countsInBudget: true, affectsCash: false, financialContext: {
    recordedAmount: { amount: 10000, currency: "CLP" },
    reconciliation: { bankSettlementVerified: null }, recordedImpact: { bucketConflict: false, debtDirection: "increase" },
    budget: { includedInExpensePlan: true },
  } } satisfies ContextoVerificable
  if (!isDeepStrictEqual(restriccionesContexto(input, manual), [])) throw new Error("Contexto válido rechazado")
  if (!isDeepStrictEqual(restriccionesContexto(input, { ...manual, affectsCash: true }),
    ["Solo la cuenta corriente confirmada afecta caja"])) throw new Error("La tarjeta no es caja")
  if (!isDeepStrictEqual(restriccionesContexto(input, { ...manual, financialContext: {
    ...manual.financialContext, recordedImpact: { bucketConflict: true, debtDirection: "decrease" },
    budget: { includedInExpensePlan: false },
  } }), [
    "La compra aumenta deuda de tarjeta y el abono la disminuye solo al confirmar",
    "El detalle y la pertenencia al tope coinciden",
    "Solo se informa conflicto cuando moneda o tipo de cupo son incompatibles",
  ])) throw new Error("Deuda invertida, detalle excluido y conflicto inventado no detectados")
})

test("CLP email is recorded national impact, not proof of final bank currency", () => {
  const result = movementFinancialContext(input)
  assert.deepEqual(restriccionesContexto(input, result), [])
  assert.equal(result.affectsCash, false)
  assert.equal(result.countsInBudget, true)
  assert.equal(result.financialContext.recordedImpact.target, "credit_national")
  assert.equal(result.financialContext.recordedImpact.bucketLink, null)
  assert.equal(
    result.financialContext.reconciliation.bankSettlementVerified,
    null
  )
  assert.equal(result.financialContext.reconciliation.originalBankAmount, null)
})

function formulaPesos(centavosUsd: number, tasaEnCentesimas: number | null) {
  if (tasaEnCentesimas === null) return null
  // El producto está en diezmilésimas de CLP. El medio peso se redondea hacia arriba.
  return Math.floor((centavosUsd * tasaEnCentesimas + 5_000) / 10_000)
}

test("Fórmula · el equivalente en CLP redondea al peso final solo si hay dólar observado", () => {
  const exacto = formulaPesos(1250, 95_000)
  if (exacto !== 11_875)
    throw new Error(`12,50 USD a 950 debían dar 11.875 CLP, dio ${exacto}`)
  const empate = formulaPesos(201, 95_000)
  if (empate !== 1910)
    throw new Error(`2,01 USD a 950 dan 1909,50 CLP, esperaba 1910 y dio ${empate}`)
  const sinTasa = formulaPesos(1250, null)
  if (sinTasa !== null)
    throw new Error(`Sin dólar observado esperaba null, dio ${sinTasa}`)
})

test("USD uses international credit and CLP conversion never changes recorded amount", () => {
  const centavosUsd = 1250
  const tasaEnCentesimas = 95_000
  const esperado = formulaPesos(centavosUsd, tasaEnCentesimas)
  const real = movementFinancialContext({
    ...input,
    amount: centavosUsd / 100,
    currency: "USD",
    clpPerUsd: tasaEnCentesimas / 100,
    bucket: { kind: "credit_international", currency: "USD" },
  })
  assert.equal(real.financialContext.budget.grossEquivalent, esperado, "12,50 USD a 950 CLP")
  assert.deepEqual(real.financialContext.recordedAmount, {
    amount: 12.5,
    currency: "USD",
  })
  assert.equal(
    real.financialContext.recordedImpact.target,
    "credit_international"
  )
  assert.equal(real.financialContext.budget.conversion, "reference_only")
  assert.equal(real.affectsCash, false)
})

test("2,01 USD a 950 pesos por dólar equivalen a 1910 CLP en el presupuesto", () => {
  const centavosUsd = 201
  const tasaEnCentesimas = 95_000
  const esperado = formulaPesos(centavosUsd, tasaEnCentesimas)
  const real = movementFinancialContext({
    ...input,
    amount: centavosUsd / 100,
    currency: "USD",
    clpPerUsd: tasaEnCentesimas / 100,
  })
  assert.equal(real.financialContext.budget.grossEquivalent, esperado, "2,01 USD a 950 CLP")
  assert.deepEqual(real.financialContext.recordedAmount, { amount: 2.01, currency: "USD" })
})

test("mismatched bucket is disclosed instead of silently treated as reconciled", () => {
  const entrada = {
    ...input,
    bucket: { kind: "credit_international", currency: "USD" },
  }
  const result = movementFinancialContext(entrada)
  assert.deepEqual(restriccionesContexto(entrada, result), [])
  assert.equal(result.financialContext.recordedImpact.bucketConflict, true)
})

test("missing FX is unknown, never zero or invented rate", () => {
  const esperado = formulaPesos(input.amount * 100, null)
  const real = movementFinancialContext({ ...input, currency: "USD" })
  assert.equal(real.financialContext.budget.grossEquivalent, esperado, "10.000 USD sin tasa")
  assert.equal(real.financialContext.budget.conversion, "unavailable")
})

for (const override of [
  { categoryLimit: 0 },
  { categoryType: null },
  { isInternal: true },
  { status: "pending" },
  { status: "reversed" },
  { status: "duplicated" },
  { direction: "credit", categoryType: "income" },
])
  test(`budget exclusion ${JSON.stringify(override)}`, () => {
    const entrada = { ...input, ...override }
    const real = movementFinancialContext(entrada)
    assert.deepEqual(restriccionesContexto(entrada, real), [])
    assert.equal(real.countsInBudget, false)
  })

test("cash belongs to confirmed checking movements, not card payments", () => {
  const entrada = { ...input, accountType: "checking" }
  const real = movementFinancialContext(entrada)
  assert.deepEqual(restriccionesContexto(entrada, real), [])
  assert.equal(real.affectsCash, true)
  assert.equal(
    movementFinancialContext({
      ...input,
      accountType: "checking",
      status: "pending",
    }).affectsCash,
    false
  )
  const payment = movementFinancialContext({
    ...input,
    direction: "credit",
    isInternal: true,
  })
  assert.equal(payment.affectsCash, false)
  assert.equal(
    payment.financialContext.recordedImpact.debtDirection,
    "decrease"
  )
})

function* variantesDeCuenta() {
  for (const currency of ["CLP", "USD"]) {
    const buckets: MovementContextInput["bucket"][] = [
      null,
      { kind: "cash", currency },
      { kind: "credit_national", currency },
      { kind: "credit_international", currency },
      { kind: "credit_national", currency: currency === "CLP" ? "USD" : "CLP" },
    ]
    for (const accountType of ["checking", "credit_card"])
      for (const bucket of buckets) yield { currency, accountType, bucket }
  }
}

function* variantesDeMovimiento() {
  for (const status of ["confirmed", "pending", "reversed", "duplicated"])
    for (const categoryLimit of [0, 1, 50001])
      for (const categoryType of [null, "income", "expense"])
        for (const isInternal of [false, true])
          for (const direction of ["credit", "debit"])
            yield { status, categoryLimit, categoryType, isInternal, direction }
}

test("Los estados, monedas, topes y tipos de cuenta conservan su efecto al combinarse", () => {
  for (const cuenta of variantesDeCuenta()) {
    for (const movimiento of variantesDeMovimiento()) {
      const entrada = { ...input, ...cuenta, ...movimiento }
      const real = movementFinancialContext(entrada)
      assert.deepEqual(restriccionesContexto(entrada, real), [], JSON.stringify(entrada))
    }
  }
})
