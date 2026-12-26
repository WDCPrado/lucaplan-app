// Editar un movimiento conciliado (WDC-123): tocar importe o fecha borra su conciliación;
// tocar solo categoría o descripción la conserva. Contrato propuesto: `UpdateTransaction`
// lleva `clearReconciliation?: boolean` y el repo deja `reconciliation` en null cuando es true.
// Corre con: node --test arch/v1/application/finance-use-cases/update-transaction-reconciliation.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { Money } from "../../domain/finance/money.ts"
import type {
  Account,
  AccountRepository,
  CategoryRepository,
  Transaction,
  TransactionRepository,
  UpdateTransaction,
} from "../../domain/finance/finance.domain.ts"
import { NotOwnerError } from "../../domain/finance/finance.domain.ts"
import { updateTransaction } from "./update-transaction-use-case.ts"

const account: Account = {
  id: "a1",
  userId: "u1",
  bankId: "b1",
  name: "Tarjeta",
  accountType: "credit_card",
  currency: "CLP",
  balance: Money.of(0, "CLP"),
  color: null,
  cardLast4: null,
  provider: "manual",
  externalId: null,
}
const conciliado = (over: Partial<Transaction> = {}): Transaction => ({
  id: "t1",
  userId: "u1",
  accountId: "a1",
  categoryId: "super",
  date: new Date("2026-10-06T00:00:00Z"),
  description: "LIDER EXPRESS 12",
  amount: Money.of(12990, "CLP"),
  direction: "debit",
  status: "confirmed",
  isInternal: false,
  externalId: null,
  ...over,
})

/** Repo en memoria que guarda la conciliación aparte, como la columna `reconciliation`. */
function depsWith(tx: Transaction) {
  const row = { tx, reconciliation: { source: "Cartola octubre", evidence: "fila 4" } as unknown }
  const accounts = {
    findById: async (id: string) => (id === account.id ? account : null),
  } as unknown as AccountRepository
  const transactions = {
    findById: async (id: string) => (id === row.tx.id ? row.tx : null),
    update: async (input: UpdateTransaction & { clearReconciliation?: boolean }) => {
      if (input.clearReconciliation) row.reconciliation = null
      row.tx = { ...row.tx, ...input }
      return row.tx
    },
  } as unknown as TransactionRepository
  const categories = {
    findById: async (id: string) => ({ id, userId: id === "ajena" ? "u2" : "u1" }),
  } as unknown as CategoryRepository
  return { deps: { accounts, transactions, categories }, row }
}
const edit = (over: Partial<Parameters<typeof updateTransaction>[2]> = {}) => ({
  transactionId: "t1",
  description: "LIDER EXPRESS 12",
  amount: 12990,
  direction: "debit" as const,
  categoryId: "super",
  date: new Date("2026-10-06"),
  ...over,
})

test("editar el importe o la fecha de un movimiento conciliado le quita la conciliación; cambiar solo categoría o descripción la conserva", async () => {
  // Importe: un peso de diferencia ya cuenta.
  const importe = depsWith(conciliado())
  await updateTransaction(importe.deps, "u1", edit({ amount: 12991 }))
  assert.equal(importe.row.reconciliation, null, "importe")

  // Fecha: un día después.
  const fecha = depsWith(conciliado())
  await updateTransaction(fecha.deps, "u1", edit({ date: new Date("2026-10-07") }))
  assert.equal(fecha.row.reconciliation, null, "fecha")

  // Moneda: conciliado en USD sobre una tarjeta en CLP; editarlo lo deja en USD, sin conversión
  // (el saldo lo ajusta el adapter Prisma; no se prueba aquí). Editar solo la descripción conserva la conciliación.
  const usd = depsWith(conciliado({ amount: Money.of(13.5, "USD") }))
  await updateTransaction(usd.deps, "u1", edit({ amount: 13.5, description: "AMAZON" }))
  assert.deepEqual(usd.row.tx.amount, Money.of(13.5, "USD"), "sigue en USD con el mismo importe")
  assert.notEqual(usd.row.reconciliation, null, "USD: solo descripción la conserva")
  // Editar su importe sí la borra.
  const usdImporte = depsWith(conciliado({ amount: Money.of(13.5, "USD") }))
  await updateTransaction(usdImporte.deps, "u1", edit({ amount: 14 }))
  assert.deepEqual(usdImporte.row.tx.amount, Money.of(14, "USD"), "nuevo importe en USD")
  assert.equal(usdImporte.row.reconciliation, null, "USD: importe la borra")

  // Solo categoría y descripción, misma fecha civil e importe: se conserva.
  const meta = depsWith(conciliado())
  await updateTransaction(
    meta.deps,
    "u1",
    edit({ categoryId: "hogar", description: "Supermercado Líder", date: new Date("2026-10-06") })
  )
  assert.notEqual(meta.row.reconciliation, null, "categoría y descripción")
})

test("WDC-179: editar sin fecha conserva la del movimiento (no la mueve a hoy) ni borra la conciliación", async () => {
  const sinFecha = depsWith(conciliado())
  await updateTransaction(sinFecha.deps, "u1", edit({ date: undefined, description: "Supermercado" }))
  assert.equal(sinFecha.row.tx.date.toISOString(), "2026-10-06T00:00:00.000Z")
  assert.notEqual(sinFecha.row.reconciliation, null)
})

// Cada persona solo usa lo suyo: una categoría ajena se rechaza y no deja rastro.
function restriccionesDueno(intento: { persona: string; dueno: string }, resultado: { rechazado: boolean; cambio: boolean }) {
  const ajeno = intento.persona !== intento.dueno
  const errores = []
  if (ajeno && !resultado.rechazado) errores.push("Se aceptó algo de otra persona")
  if (ajeno && resultado.cambio) errores.push("Quedó un cambio")
  if (!ajeno && resultado.rechazado) errores.push("Se rechazó algo propio")
  return errores
}

async function intentar(accion: () => Promise<unknown>, cambio: () => boolean) {
  const rechazado = await accion().then(() => false, (error) => error instanceof NotOwnerError)
  return { rechazado, cambio: cambio() }
}

test("Modelo · una categoría de otra persona se rechaza sin cambiar nada", () => {
  const ajena = { persona: "u1", dueno: "u2" }
  if (!isDeepStrictEqual(restriccionesDueno(ajena, { rechazado: true, cambio: false }), []))
    throw new Error("Rechazar sin cambios es lo correcto")
  if (!isDeepStrictEqual(restriccionesDueno(ajena, { rechazado: false, cambio: true }), ["Se aceptó algo de otra persona", "Quedó un cambio"]))
    throw new Error("Aceptarla es una falla")
  if (!isDeepStrictEqual(restriccionesDueno({ persona: "u1", dueno: "u1" }, { rechazado: true, cambio: false }), ["Se rechazó algo propio"]))
    throw new Error("Lo propio se acepta")
})

test("Un movimiento propio no puede quedar en la categoría de otra persona", async () => {
  const { deps, row } = depsWith(conciliado())
  const resultado = await intentar(() => updateTransaction(deps, "u1", edit({ categoryId: "ajena" })), () => row.tx.categoryId !== "super")
  const ajena = { persona: "u1", dueno: "u2" }
  assert.deepEqual(restriccionesDueno(ajena, resultado), [])
})
