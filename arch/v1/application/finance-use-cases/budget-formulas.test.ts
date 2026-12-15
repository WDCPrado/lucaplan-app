// WDC-183: el ingreso del plan cuenta solo abonos reales (correo, cartola o anteriores a la cartola).
import test from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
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

// Tabla: todas las condiciones del abono real son necesarias; ninguna compensa otra.
function restriccionesAbono(entrada: Parameters<typeof isPlanIncome>[0], cuenta: boolean) {
  const exclusiones = [entrada.direction !== "credit", entrada.status !== "confirmed", entrada.isInternal,
    entrada.creditKind !== "income", entrada.origin === "system"]
  return cuenta === exclusiones.some(Boolean) ? ["Solo el abono real confirmado externo de ingreso cuenta"] : []
}

test("Modelo · elegibilidad del abono real", () => {
  const entrada = { direction: "credit", status: "confirmed", isInternal: false, creditKind: "income", origin: "statement" } as const
  if (!isDeepStrictEqual(restriccionesAbono(entrada, true), [])) throw new Error("Abono real válido rechazado")
  if (!isDeepStrictEqual(restriccionesAbono({ ...entrada, origin: "system" }, true),
    ["Solo el abono real confirmado externo de ingreso cuenta"])) throw new Error("Ingreso del sistema contado")
})

test("El origen bancario no convierte un reembolso, reverso, interno o cargo en ingreso", () => {
  for (const origin of ["system", "email", "statement", "legacy"] as const)
    for (const status of ["confirmed", "pending", "reversed", "duplicated"] as const)
      for (const direction of ["credit", "debit"] as const)
        for (const creditKind of [null, "income", "reimbursement", "reversal"] as const)
          for (const isInternal of [false, true]) {
            const entrada = { origin, status, direction, creditKind, isInternal }
            const real = isPlanIncome(entrada)
            assert.deepEqual(restriccionesAbono(entrada, real), [], JSON.stringify(entrada))
          }
})
