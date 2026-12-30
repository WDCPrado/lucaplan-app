import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { budgetedExpenseRejection } from "./reimbursement.domain.ts"

type Caso = { vinculo: "ninguno" | "automatico" | "manual"; dia: number; categoria: "igual" | "otra" | "inactiva" | "ingreso" | "sin" }

function restriccionesCorreccion(caso: Caso, salida: { aceptada: boolean }) {
  const errores: string[] = []
  const valida = caso.categoria === "igual" || caso.categoria === "otra"
  if (caso.vinculo === "ninguno" && !salida.aceptada) errores.push("Sin reembolso no se restringe nada")
  if (caso.vinculo === "automatico" && salida.aceptada !== valida) errores.push("El reembolso sigue a su gasto si la categoría de gasto está activa")
  if (caso.vinculo === "manual" && salida.aceptada !== (caso.categoria === "igual" && caso.dia >= 1 && caso.dia <= 30))
    errores.push("Un tope ajustado a mano conserva categoría y período")
  return errores
}

test("Modelo · corregir un gasto reembolsado desde la cartola", () => {
  if (!isDeepStrictEqual(restriccionesCorreccion({ vinculo: "manual", dia: 30, categoria: "igual" }, { aceptada: true }), []))
    throw new Error("rechazó moverlo dentro de su período")
  if (!isDeepStrictEqual(restriccionesCorreccion({ vinculo: "manual", dia: 31, categoria: "igual" }, { aceptada: true }), ["Un tope ajustado a mano conserva categoría y período"]))
    throw new Error("aceptó moverlo a otro período")
})

const corregir = ({ vinculo, dia, categoria }: Caso) => {
  const fecha = new Date(Date.UTC(2026, 10, dia)).toISOString().slice(0, 10)
  const category = { igual: { type: "expense", isActive: true }, otra: { type: "expense", isActive: true }, inactiva: { type: "expense", isActive: false }, ingreso: { type: "income", isActive: true }, sin: null }[categoria]
  const vinculos = vinculo === "ninguno" ? [] : [{ manual: vinculo === "manual", period: { start: "2026-11-01", end: "2026-11-30" } }]
  return { aceptada: budgetedExpenseRejection(vinculos, { date: fecha, categoryChanged: categoria !== "igual", category }) === null }
}

test("Dado un gasto con o sin reembolso, cuando la cartola cambia su fecha o categoría, entonces se acepta solo si el reembolso puede seguirlo", () => {
  for (const vinculo of ["ninguno", "automatico", "manual"] as const)
    for (const dia of [0, 1, 15, 30, 31])
      for (const categoria of ["igual", "otra", "inactiva", "ingreso", "sin"] as const) {
        const caso = { vinculo, dia, categoria }
        const salida = corregir(caso)
        assert.deepEqual(restriccionesCorreccion(caso, salida), [], JSON.stringify(caso))
      }
})
