import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { netTotal, overLimitFirst } from "./finance-lists.ts"

const mov = (amount: number, extra: Partial<Parameters<typeof netTotal>[0][number]> = {}) => ({
  amount, amountClp: null, currency: "CLP", direction: "debit" as const, isInternal: false, ...extra,
})

const neto = (abonos: number[], cargos: number[]) =>
  abonos.reduce((s, n) => s + n, 0) - cargos.reduce((s, n) => s + n, 0)

test("Fórmula · total del día: abonos menos cargos", () => {
  const calculado = neto([20_000], [5_000, 1_000])
  if (!isDeepStrictEqual(calculado, 14_000)) throw new Error(`Fórmula inválida: ${calculado}`)
})

test("el total del día suma abonos, resta cargos y usa el equivalente en pesos del dólar", () => {
  const esperado = neto([20_000], [5_000, 9_500])
  const real = netTotal([
    mov(20_000, { direction: "credit" }),
    mov(5_000),
    mov(10, { currency: "USD", amountClp: 9_500 }),
    mov(700_000, { isInternal: true }), // ajuste de saldo: no es gasto ni ingreso
  ])
  assert.equal(real, esperado)
  // Sin equivalente en pesos no se muestra una suma incompleta.
  assert.equal(netTotal([mov(5_000), mov(10, { currency: "USD" })]), null)
})

// Cuántas categorías quedan a la vista: cinco, o todas las pasadas si son más.
const aLaVista = (pasadas: number) => (pasadas > 5 ? pasadas : 5)

test("Fórmula · categorías a la vista", () => {
  const calculado = aLaVista(7)
  if (!isDeepStrictEqual(calculado, 7)) throw new Error(`Fórmula inválida: ${calculado}`)
})

test("ninguna categoría que pasó su tope queda escondida", () => {
  const categorias = [100, -10, 50, -300, -20, -30, -40, -50, 0].map((available) => ({ available }))
  const esperado = aLaVista(6)
  const real = overLimitFirst(categorias)
  assert.equal(real.visible, esperado)
  assert.deepEqual(
    real.sorted.map((c) => c.available),
    [-300, -50, -40, -30, -20, -10, 100, 50, 0]
  )
})
