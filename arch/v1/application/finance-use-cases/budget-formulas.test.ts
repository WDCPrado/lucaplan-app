// WDC-183: el ingreso del plan cuenta solo abonos reales (correo, cartola o anteriores a la cartola).
import test from "node:test"
import assert from "node:assert/strict"
import type { TransactionOrigin } from "../../domain/finance/finance.domain.ts"
import { isPlanIncome } from "./budget-formulas.ts"

function formulaOrigen(origen: TransactionOrigin) {
  return ["email", "statement", "legacy"].includes(origen)
}

test("Fórmula · un abono real cuenta como ingreso y uno programado todavía no", () => {
  const programado = formulaOrigen("system")
  if (programado !== false) throw new Error(`El abono programado debía quedar fuera, dio ${programado}`)
  const recibido = formulaOrigen("statement")
  if (recibido !== true) throw new Error(`El abono de cartola debía contar, dio ${recibido}`)
})

test("una recurrente de ingreso marcada pagada (origin system) no es ingreso del plan hasta que llega del banco", () => {
  const abono = { direction: "credit", status: "confirmed", isInternal: false, creditKind: "income" } as const
  for (const origin of ["system", "email", "statement", "legacy"] as const) {
    const esperado = formulaOrigen(origin)
    const real = isPlanIncome({ ...abono, origin })
    assert.equal(real, esperado, origin)
  }
})
