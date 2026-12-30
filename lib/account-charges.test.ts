import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { accountCharges } from "./account-charges.ts"

type Tx = Parameters<typeof accountCharges>[0][number]
type Salida = ReturnType<typeof accountCharges>

const mov = (cambios: Partial<Tx>): Tx => ({
  accountId: "visa",
  amount: 1000,
  amountClp: null,
  currency: "CLP",
  direction: "debit",
  status: "confirmed",
  isInternal: false,
  categoryId: "comida",
  categoryName: "Comida",
  categoryIcon: null,
  categoryColor: null,
  ...cambios,
})

function restriccionesCargos(incluidos: Record<string, number>, sinPesos: number, s: Salida): string[] {
  const errores: string[] = []
  const esperado = Object.values(incluidos).reduce((a, b) => a + b, 0)
  if (s.total !== esperado) errores.push("el total suma solo los cargos confirmados de esta cuenta")
  if (s.groups.reduce((a, g) => a + g.amount, 0) !== s.total) errores.push("las categorías suman el total")
  for (const g of s.groups) if (incluidos[g.id] !== g.amount) errores.push(`${g.id}: monto de la categoría`)
  if (s.groups.length !== Object.keys(incluidos).length) errores.push("una fila por categoría con cargos")
  if (s.groups.some((g, i) => i > 0 && s.groups[i - 1].amount < g.amount)) errores.push("la mayor va primero")
  if (s.unconverted !== sinPesos) errores.push("se avisa lo que no tiene equivalente en pesos")
  return errores
}

test("Modelo · los cargos de una tarjeta se reparten por categoría sin perder ni sumar de más", () => {
  const grupo = (id: string, amount: number) => ({ id, name: id, icon: null, color: null, amount })
  const aMano = { total: 700, unconverted: 0, groups: [grupo("super", 500), grupo("comida", 200)] }
  if (!isDeepStrictEqual(restriccionesCargos({ super: 500, comida: 200 }, 0, aMano), [])) throw new Error("El modelo rechaza el reparto correcto")
  const conPago = { ...aMano, total: 900 }
  if (!isDeepStrictEqual(restriccionesCargos({ super: 500, comida: 200 }, 0, conPago), ["el total suma solo los cargos confirmados de esta cuenta", "las categorías suman el total"])) throw new Error("El modelo acepta sumar un pago como gasto")
})

test("El detalle de la tarjeta deja fuera otras cuentas, abonos, pendientes y ajustes de saldo", () => {
  const txs = [
    mov({ amount: 4000 }),
    mov({ amount: 9000, categoryId: "super", categoryName: "Supermercado" }),
    mov({ amount: 1500, categoryId: null, categoryName: null }),
    mov({ currency: "USD", amount: 10, amountClp: 9500 }),
    mov({ currency: "USD", amount: 20, amountClp: null }),
    mov({ amount: 70000, accountId: "corriente" }),
    mov({ amount: 80000, direction: "credit" }),
    mov({ amount: 90000, status: "pending" }),
    mov({ amount: 60000, status: "reversed" }),
    mov({ amount: 50000, isInternal: true }),
  ]
  const real = accountCharges(txs, "visa")
  assert.deepEqual(restriccionesCargos({ comida: 13500, super: 9000, "sin-categoria": 1500 }, 1, real), [])
  assert.equal(real.groups.at(-1)?.name, "Sin categoría")
})
