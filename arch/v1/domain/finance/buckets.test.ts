// Invariantes de buckets/sobregiro. Corre con:
//   node --test arch/v1/domain/finance/buckets.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { CurrencyMismatchError, Money, type CurrencyCode } from "./money.ts"
import { bucketIsCash, overdraftUsed, BUCKET_KINDS, type BucketKind } from "./finance.domain.ts"

function formulaDeudaCLP(cupo: number, disponible: number, monedaDisponible: CurrencyCode) {
  return monedaDisponible === "CLP" ? cupo - disponible : "monedas incompatibles"
}

test("Fórmula · la deuda de la línea en pesos excluye el disponible de otra moneda", () => {
  const usado = formulaDeudaCLP(500, 350, "CLP")
  if (usado !== 150) throw new Error(`500 − 350 debía dar 150 CLP, dio ${usado}`)
  const mezcla = formulaDeudaCLP(500, 350, "USD")
  if (mezcla !== "monedas incompatibles")
    throw new Error(`500 CLP y 350 USD debían ser incompatibles, dio ${mezcla}`)
})

function deudaDeLineaCLP(cupo: number, disponible: number, monedaDisponible: CurrencyCode) {
  try {
    return overdraftUsed(Money.of(cupo, "CLP"), Money.of(disponible, monedaDisponible)).toMajor()
  } catch (error) {
    if (!(error instanceof CurrencyMismatchError)) throw error
    return "monedas incompatibles"
  }
}

test("overdraftUsed = autorizado − disponible (caso BCH: línea 1M sin usar ⇒ 0)", () => {
  const esperado = formulaDeudaCLP(1_000_000, 1_000_000, "CLP")
  const real = deudaDeLineaCLP(1_000_000, 1_000_000, "CLP")
  assert.equal(real, esperado, "línea de 1.000.000 CLP íntegramente disponible")
})

test("overdraftUsed refleja la deuda al girar contra la línea (900k disp ⇒ 100k usado)", () => {
  const esperado = formulaDeudaCLP(1_000_000, 900_000, "CLP")
  const real = deudaDeLineaCLP(1_000_000, 900_000, "CLP")
  assert.equal(real, esperado, "900.000 CLP disponibles de 1.000.000 CLP")
})

test("overdraftUsed no mezcla monedas (CLP vs USD lanza)", () => {
  const esperado = formulaDeudaCLP(1_000, 1_000, "USD")
  const real = deudaDeLineaCLP(1_000, 1_000, "USD")
  assert.equal(real, esperado, "cupo de 1.000 CLP y disponible de 1.000 USD")
})

function formulaCaja(tipo: BucketKind) {
  const origen: Record<BucketKind, "saldo" | "crédito"> = {
    cash: "saldo",
    overdraft: "crédito",
    credit_national: "crédito",
    credit_international: "crédito",
  }
  return origen[tipo] === "saldo"
}

test("Fórmula · la línea y los cupos de tarjeta quedan fuera de la caja", () => {
  const caja = formulaCaja("cash")
  if (caja !== true) throw new Error(`El saldo debía contar como caja, dio ${caja}`)
  const linea = formulaCaja("overdraft")
  if (linea !== false) throw new Error(`La línea debía quedar fuera de caja, dio ${linea}`)
})

test("solo `cash` cuenta como caja activa", () => {
  for (const tipo of new Set<BucketKind>(["cash", ...BUCKET_KINDS])) {
    const esperado = formulaCaja(tipo)
    const real = bucketIsCash(tipo)
    assert.equal(real, esperado, tipo)
  }
})
