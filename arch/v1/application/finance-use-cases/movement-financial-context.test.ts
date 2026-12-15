import test from "node:test"
import assert from "node:assert/strict"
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

test("CLP email is recorded national impact, not proof of final bank currency", () => {
  const result = movementFinancialContext(input)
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
  const result = movementFinancialContext({
    ...input,
    bucket: { kind: "credit_international", currency: "USD" },
  })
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
    assert.equal(
      movementFinancialContext({ ...input, ...override }).countsInBudget,
      false
    )
  })

test("cash belongs to confirmed checking movements, not card payments", () => {
  assert.equal(
    movementFinancialContext({ ...input, accountType: "checking" }).affectsCash,
    true
  )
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
