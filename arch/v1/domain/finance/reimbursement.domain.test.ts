import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { netBudgetTransactions } from "../../application/finance-use-cases/net-budget-transactions.ts"
import type { Transaction } from "./finance.domain.ts"
import { Money, type CurrencyCode } from "./money.ts"
import {
  compareReimbursement,
  maxReimbursementCredit,
  reimbursedExpense,
  suggestedReimbursementCredit,
} from "./reimbursement.domain.ts"

type Caso = { gastoUsdCentavos: number; abonoClp: number; tasaCentavos: number }

function restriccionesDevolucion(caso: Caso, devuelto: Money | null): string[] {
  const devueltoCentavos = devuelto && Number(devuelto.minor)
  const enClp = (centavos: number) => (centavos * caso.tasaCentavos) / 10_000
  const gasto = Math.round(enClp(caso.gastoUsdCentavos))
  const excede = caso.abonoClp * 10 > gasto * 11
  if (devueltoCentavos === null) return excede ? [] : ["rechaza un abono dentro del margen"]
  const fallas: string[] = []
  if (excede) fallas.push("acepta un abono que supera el margen")
  if (devueltoCentavos > caso.gastoUsdCentavos) fallas.push("libera más de lo consumido")
  if (Math.round(enClp(devueltoCentavos)) > caso.abonoClp) fallas.push("libera más de lo recibido")
  if (devueltoCentavos < caso.gastoUsdCentavos && Math.round(enClp(devueltoCentavos + 1)) <= caso.abonoClp)
    fallas.push("deja sin liberar un centavo cubierto")
  return fallas
}

test("Modelo · lo devuelto no supera lo consumido ni lo recibido y aprovecha cada centavo cubierto", () => {
  const caso = { gastoUsdCentavos: 1000, abonoClp: 4750, tasaCentavos: 95_000 }
  if (!isDeepStrictEqual(restriccionesDevolucion(caso, Money.of(5, "USD")), [])) throw new Error("US$5,00 es la mitad exacta")
  if (!isDeepStrictEqual(restriccionesDevolucion(caso, Money.of(5.01, "USD")), ["libera más de lo recibido"])) throw new Error("US$5,01 excede el abono")
  if (!isDeepStrictEqual(restriccionesDevolucion(caso, Money.of(4.99, "USD")), ["deja sin liberar un centavo cubierto"])) throw new Error("US$4,99 se queda corto")
  if (!isDeepStrictEqual(restriccionesDevolucion({ ...caso, abonoClp: 10_451 }, Money.of(10, "USD")), ["acepta un abono que supera el margen"]))
    throw new Error("$10.451 supera $9.500 en más de 10 %")
})

test("Un abono en pesos devuelve un gasto en dólares, total o parcial, sin liberar de más", () => {
  let semilla = 266
  const azar = (max: number) => {
    semilla = (semilla * 1_103_515_245 + 12_345) % 2_147_483_648
    return 1 + (semilla % max)
  }
  for (let i = 0; i < 3000; i++) {
    const gastoUsdCentavos = azar(50_000)
    const tasaCentavos = 80_000 + azar(30_000)
    const equivalente = Math.round((gastoUsdCentavos * tasaCentavos) / 10_000)
    const abonoClp = [azar(equivalente * 2), equivalente, Math.max(1, equivalente - 1), equivalente + 1][i % 4]
    const caso = { gastoUsdCentavos, abonoClp, tasaCentavos }
    const real = reimbursedExpense(Money.fromMinor(gastoUsdCentavos, "USD"), Money.of(abonoClp, "CLP"), tasaCentavos / 100)
    assert.deepEqual(restriccionesDevolucion(caso, real), [], JSON.stringify(caso))
  }
})

test("Dado un gasto de US$10 y un abono de $9.700 al dólar de $950, el reembolso es total y la diferencia es +$200", () => {
  const gasto = Money.of(10, "USD")
  const abono = Money.of(9700, "CLP")
  assert.equal(reimbursedExpense(gasto, abono, 950)?.toMajor(), 10)
  assert.deepEqual(compareReimbursement(gasto, abono, 950), { expenseClp: 9500, creditClp: 9700, differenceClp: 200 })
})

test("Dado un gasto en pesos y un abono en dólares, cada importe conserva su moneda", () => {
  const gasto = Money.of(9500, "CLP")
  assert.equal(reimbursedExpense(gasto, Money.of(5.5, "USD"), 950)?.toMajor(), 5225)
  assert.equal(reimbursedExpense(gasto, Money.of(10.5, "USD"), 950)?.toMajor(), 9500)
  assert.equal(reimbursedExpense(gasto, Money.of(11.01, "USD"), 950), null)
})

test("El monto propuesto es el abono completo si calza, o el equivalente si el abono es mucho mayor", () => {
  const gasto = Money.of(10, "USD")
  assert.equal(maxReimbursementCredit(gasto, "CLP", 950).toMajor(), 10_450)
  assert.equal(suggestedReimbursementCredit(gasto, Money.of(9700, "CLP"), 950).toMajor(), 9700)
  assert.equal(suggestedReimbursementCredit(gasto, Money.of(80_000, "CLP"), 950).toMajor(), 9500)
  const propuesto = suggestedReimbursementCredit(Money.of(9505, "CLP"), Money.of(100, "USD"), 950)
  assert.equal(propuesto.toMajor(), 10.01, "en dólares sube un centavo para no dejar $5 pendientes")
  assert.equal(reimbursedExpense(Money.of(9505, "CLP"), propuesto, 950)?.toMajor(), 9505)
  assert.equal(suggestedReimbursementCredit(Money.of(8000, "CLP"), Money.of(80_000, "CLP"), 1).toMajor(), 8000)
})

test("Al vincular un abono en pesos a un gasto en dólares, el gasto baja en dólares y el abono deja de ser ingreso en pesos", async () => {
  const tx = (id: string, amount: number, currency: CurrencyCode, direction: "debit" | "credit") => ({
    id, amount: Money.of(amount, currency), direction, status: "confirmed", isInternal: false,
    creditKind: direction === "credit" ? "income" : null, date: new Date("2026-11-05"),
  }) as Transaction
  const movimientos = [tx("gasto", 20, "USD", "debit"), tx("parcial", 5000, "CLP", "credit"), tx("total", 9700, "CLP", "credit")]
  const links = [
    { expenseId: "gasto", creditId: "parcial", amount: 4.2, creditAmount: 4000 },
    { expenseId: "gasto", creditId: "total", amount: 10.1, creditAmount: 9700 },
  ]
  const netos = await netBudgetTransactions({ reimbursements: { listForTransactions: async () => links } }, "u1", movimientos)
  assert.deepEqual(netos.map(t => [t.amount.toMajor(), t.amount.currency, t.creditKind]), [
    [5.7, "USD", null], [1000, "CLP", "income"], [0, "CLP", "reimbursement"],
  ])
  assert.deepEqual(movimientos.map(t => t.amount.toMajor()), [20, 5000, 9700], "los importes del banco no cambian")
})
