import { test } from "node:test"
import assert from "node:assert/strict"
import { Money } from "../../domain/finance/money.ts"
import type {
  Account,
  Bank,
  Category,
  CategoryLimit,
  MonthlyBudget,
  Transaction,
} from "../../domain/finance/finance.domain.ts"
import { cache } from "react"

import {
  memoizeReads,
  type MemoizedPorts,
  type MemoStore,
} from "./request-memo.ts"
import {
  getBudgetView,
  getCurrentLiquidity,
  getPreviousMonthDebt,
  listAccounts,
  listTransactions,
  listUncategorized,
  listIncomeCredits,
  getAmountBounds,
} from "../../application/finance-use-cases/finance-read.ts"

const USER = "u1"
const YEAR = 2026
const MONTH = 8

const bank: Bank = {
  id: "b1",
  userId: USER,
  name: "Banco",
  isActive: true,
  provider: "manual",
  connectionMethod: null,
  lastSyncedAt: null,
}

const account: Account = {
  id: "a1",
  userId: USER,
  bankId: "b1",
  name: "Corriente",
  accountType: "checking",
  currency: "CLP",
  balance: Money.of(500000, "CLP"),
  color: null,
  cardLast4: null,
  provider: "manual",
  externalId: null,
}

const categories: Category[] = [
  {
    id: "c-super",
    userId: USER,
    name: "Supermercado",
    type: "expense",
    icon: null,
    color: null,
    description: null,
    paceEnabled: true,
  },
  {
    id: "c-sueldo",
    userId: USER,
    name: "Sueldo",
    type: "income",
    icon: null,
    color: null,
    description: null,
    paceEnabled: true,
  },
]

const limits: CategoryLimit[] = [
  {
    id: "l1",
    categoryId: "c-super",
    year: YEAR,
    month: MONTH,
    limit: Money.of(100000, "CLP"),
  },
]

const budgets: MonthlyBudget[] = [
  {
    id: "mb1",
    userId: USER,
    year: YEAR,
    month: MONTH,
    globalLimit: Money.of(300000, "CLP"),
  },
]

const tx = (id: string, day: number): Transaction => ({
  id,
  userId: USER,
  accountId: "a1",
  categoryId: "c-super",
  date: new Date(Date.UTC(YEAR, MONTH - 1, day)),
  description: `mov ${id}`,
  amount: Money.of(30000, "CLP"),
  direction: "debit",
  status: "confirmed",
  isInternal: false,
  externalId: null,
})

function makeDeps() {
  const calls: string[] = []
  const log =
    <A extends unknown[], R>(key: string, fn: (...args: A) => R) =>
    (...args: A): R => {
      calls.push(`${key}(${JSON.stringify(args)})`)
      return fn(...args)
    }

  const deps = {
    accounts: {
      listByUser: log("accounts.listByUser", async () => [account]),
    },
    banks: {
      listByUser: log("banks.listByUser", async () => [bank]),
    },
    balanceBuckets: {
      listByUser: log("balanceBuckets.listByUser", async () => []),
    },
    categories: {
      listByUser: log("categories.listByUser", async () => categories),
      listLimitsByUser: log("categories.listLimitsByUser", async () => limits),
    },
    monthlyBudgets: {
      listByUser: log("monthlyBudgets.listByUser", async () => budgets),
    },
    transactions: {
      listByUserPeriod: log(
        "transactions.listByUserPeriod",
        async (_u: string, range: { start: string; end: string }) =>
          range.start === "2026-08-01" ? [tx("t1", 10), tx("t2", 20)] : []
      ),
      searchByUser: log("transactions.searchByUser", async () => []),
      amountBounds: log("transactions.amountBounds", async () => ({
        min: 0,
        max: 100000,
      })),
    },
    installments: {
      listByUser: log("installments.listByUser", async () => []),
    },
    recurring: {
      listByUser: log("recurring.listByUser", async () => []),
    },
    budgetPeriod: {
      get: log("budgetPeriod.get", async () => ({
        mode: "calendar" as const,
        overrides: {},
      })),
    },
    exchangeRates: {
      async clpPerUsdAt(): Promise<never> {
        throw new Error("no usado: todo el fixture es CLP")
      },
    },
  }
  return { deps, calls }
}

async function loadDashboard(deps: unknown) {
  const d = deps as Parameters<typeof getBudgetView>[0]
  const [
    summary,
    accounts,
    budget,
    transactions,
    uncategorized,
    incomesView,
    amountBounds,
    previousMonthDebt,
  ] = await Promise.all([
    getCurrentLiquidity(d, USER),
    listAccounts(d as unknown as Parameters<typeof listAccounts>[0], USER),
    getBudgetView(d, USER, YEAR, MONTH),
    listTransactions(d, USER, YEAR, MONTH),
    listUncategorized(
      d as unknown as Parameters<typeof listUncategorized>[0],
      USER,
      YEAR,
      MONTH
    ),
    listIncomeCredits(
      d as unknown as Parameters<typeof listIncomeCredits>[0],
      USER,
      YEAR,
      MONTH
    ),
    getAmountBounds(d, USER),
    getPreviousMonthDebt(d, USER, YEAR, MONTH),
  ])
  return {
    summary,
    accounts,
    budget,
    transactions,
    uncategorized,
    incomesView,
    amountBounds,
    previousMonthDebt,
  }
}

const memoizado = (deps: object, scope: () => MemoStore): MemoizedPorts =>
  memoizeReads(deps as unknown as MemoizedPorts, scope)

const unAmbito = () => {
  const store: MemoStore = new Map()
  return () => store
}

const sinAmbito = () => (): MemoStore => new Map()

const distintas = (calls: string[]) => [...new Set(calls)].sort()

test("la carga del dashboard repite lecturas idénticas y la memoización las deja en una sola", async () => {
  const sin = makeDeps()
  await loadDashboard(sin.deps)
  const con = makeDeps()
  await loadDashboard(memoizado(con.deps, unAmbito()))

  assert.deepEqual(distintas(con.calls), distintas(sin.calls))
  assert.equal(con.calls.length, distintas(con.calls).length)
  assert.ok(
    sin.calls.length > con.calls.length,
    `el fixture ya no reproduce la repetición (sin memo ${sin.calls.length}, con memo ${con.calls.length})`
  )
  if (process.env.PRINT_READS)
    console.log(
      `llamadas a repositorio — sin memo: ${sin.calls.length} · con memo: ${con.calls.length}`
    )
})

test("memoizar no cambia ninguna cifra del dashboard", async () => {
  const sin = await loadDashboard(makeDeps().deps)
  const con = await loadDashboard(memoizado(makeDeps().deps, unAmbito()))
  assert.deepEqual(con, sin)
})


test("con un ámbito nuevo por llamada no memoiza nada: el modo degradado sigue funcionando", async () => {
  const crudo = makeDeps()
  await loadDashboard(crudo.deps)
  const degradado = makeDeps()
  await loadDashboard(memoizado(degradado.deps, sinAmbito()))
  assert.deepEqual(degradado.calls, crudo.calls)
})

test("dos ámbitos distintos no se cruzan las claves", async () => {
  const { deps, calls } = makeDeps()
  const primero = memoizado(deps, unAmbito())
  const segundo = memoizado(deps, unAmbito())

  await primero.categories.listByUser("u1")
  await primero.categories.listByUser("u1")
  await segundo.categories.listByUser("u1")

  assert.deepEqual(calls, [
    'categories.listByUser(["u1"])',
    'categories.listByUser(["u1"])',
  ])
})

test("un rechazo no se queda pegado al ámbito: el siguiente lector reintenta", async () => {
  let intentos = 0
  const deps = {
    ...makeDeps().deps,
    categories: {
      listByUser: async () => {
        intentos++
        if (intentos === 1) throw new Error("caída transitoria")
        return categories
      },
      listLimitsByUser: async () => limits,
    },
  }
  const memo = memoizado(deps, unAmbito())

  await assert.rejects(() => memo.categories.listByUser("u1"))
  assert.deepEqual(await memo.categories.listByUser("u1"), categories)
  assert.equal(intentos, 2)
})

test("fuera de un render, `cache` de React entrega un almacén nuevo en cada llamada", () => {
  const store = cache((): MemoStore => new Map())
  assert.notEqual(store(), store())
})
