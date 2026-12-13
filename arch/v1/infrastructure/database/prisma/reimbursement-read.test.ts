import assert from "node:assert/strict"
import { test } from "node:test"
import { getReimbursementLinks } from "../../../application/finance-use-cases/finance-read.ts"
import type { Transaction } from "../../../domain/finance/finance.domain.ts"
import { Money } from "../../../domain/finance/money.ts"

const rows = [
  { id: "r2", expenseId: "gasto", creditId: "abono", amount: "1200" },
  { id: "r3", expenseId: "gasto", creditId: "ajeno", amount: "300" },
  { id: "r4", expenseId: "gasto", creditId: "pendiente", amount: "400" },
  { id: "r5", expenseId: "gasto", creditId: "borrado", amount: "500" },
  { id: "r1", expenseId: "gasto", creditId: "otro", amount: "600" },
]

// client.ts reutiliza este cliente antes de crear uno real.
const fake = {
  transaction: {
    async findFirst({ where }: { where: { id: string; userId: string } }) {
      assert.deepEqual(where, { id: where.id, userId: "u1" })
      return where.id === "ajeno" ? null : { id: where.id }
    },
  },
  expenseReimbursement: {
    async findMany({ where, orderBy }: {
      where: { userId: string; OR: [{ expenseId: string }, { creditId: string }] }
      orderBy: unknown
    }) {
      const id = where.OR[0].expenseId
      assert.deepEqual(where, { userId: "u1", OR: [{ expenseId: id }, { creditId: id }] })
      assert.deepEqual(orderBy, { createdAt: "asc" })
      assert.notEqual(id, "ajeno", "no debe consultar vínculos de un movimiento ajeno")
      if (id === "error") throw new Error("falló la consulta")
      return rows.filter(row => row.expenseId === id || row.creditId === id)
    },
  },
}
;(globalThis as unknown as { prisma: unknown }).prisma = fake
const { reimbursementReadRepository } = await import("./reimbursement-read.infrastructure.ts")

const deps = {
  reimbursements: {
    ...reimbursementReadRepository,
    listForTransactions: async (_userId: string, ids: string[]) =>
      rows.filter(row => ids.includes(row.expenseId) || ids.includes(row.creditId))
        .map(row => ({ ...row, amount: Number(row.amount) })),
  },
  transactions: {
    async findById(id: string): Promise<Transaction | null> {
      if (id === "borrado") return null
      return {
        id, userId: id === "ajeno" ? "u2" : "u1", accountId: "cuenta", categoryId: null,
        date: new Date("2026-11-03"), description: id, amount: Money.of(5000, "CLP"),
        direction: id === "gasto" ? "debit" : "credit",
        status: id === "pendiente" ? "pending" : "confirmed", isInternal: false, externalId: null,
      }
    },
  },
  accounts: { listByUser: async () => [] },
  categories: { listByUser: async () => [] },
} as unknown as Parameters<typeof getReimbursementLinks>[0]

const detail = {
  accountId: "cuenta", currency: "CLP", editable: false, amount: 5000,
  date: "2026-11-03T00:00:00.000Z", status: "confirmed", isInternal: false,
  creditKind: null, incomeSourceId: null, categoryId: null, categoryName: null,
  categoryIcon: null, categoryColor: null, remaining: null, categoryLimit: null,
  amountClp: null, recurringTemplateId: null, installmentItemId: null,
}

test("un movimiento ajeno devuelve una lista vacía sin consultar sus vínculos", async () => {
  assert.deepEqual(await getReimbursementLinks(deps, "u1", "ajeno"), { links: [] })
})

test("un gasto muestra solo los abonos propios confirmados en orden de vinculación", async () => {
  const { links } = await getReimbursementLinks(deps, "u1", "gasto")
  const credit = { ...detail, direction: "credit", reimbursementCount: 1 }
  assert.deepEqual(links, [
    { id: "r2", amount: 1200, transaction: { ...credit, id: "abono", description: "abono" } },
    { id: "r1", amount: 600, transaction: { ...credit, id: "otro", description: "otro" } },
  ])
})

test("desde el abono se ve el gasto completo y el monto parcial vinculado", async () => {
  const { links } = await getReimbursementLinks(deps, "u1", "abono")
  assert.deepEqual(links, [
    {
      id: "r2", amount: 1200,
      transaction: { ...detail, id: "gasto", description: "gasto", direction: "debit", reimbursementCount: 5 },
    },
  ])
})

test("un error de lectura se propaga al manejo de errores de la ruta", async () => {
  await assert.rejects(getReimbursementLinks(deps, "u1", "error"), /falló la consulta/)
})
