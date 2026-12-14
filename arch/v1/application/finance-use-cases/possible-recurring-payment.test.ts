import { test } from "node:test"
import assert from "node:assert/strict"
import { listRecurringCandidates, listRecurringView } from "./finance-read.ts"
import { Money } from "../../domain/finance/money.ts"
import type { Transaction } from "../../domain/finance/finance.domain.ts"
import type { RecurringTemplate } from "../../domain/finance/recurring.domain.ts"

const now = new Date("2026-12-06T15:00:00Z")
const rent: RecurringTemplate = {
  id: "rent",
  userId: "me",
  label: "Arriendo",
  accountId: "bank",
  categoryId: "home",
  description: "ARRIENDO",
  direction: "debit",
  baseAmount: Money.of(350000, "CLP"),
  tolerancePct: 5,
  currency: "CLP",
  periodicity: "monthly",
  dayOfMonth: 5,
  startDate: new Date("2026-01-01"),
  endDate: null,
  isActive: true,
  url: null,
}
const payment: Transaction = {
  id: "payment",
  userId: "me",
  accountId: "bank",
  categoryId: "home",
  origin: "statement",
  direction: "debit",
  status: "confirmed",
  date: new Date("2026-12-05"),
  isInternal: false,
  amount: Money.of(352000, "CLP"),
  description: "TEF Inmobiliaria",
  externalId: null,
}
function fixture(paid = false) {
  const rows = [payment, { ...payment, id: "other", accountId: "cash" }]
  return {
    recurring: {
      listByUser: async () => [rent],
      findById: async () => rent,
      findPeriodTransaction: async () =>
        paid
          ? { ...payment, isManual: false, recurringMatchConfirmed: true }
          : null,
    },
    categories: { listByUser: async () => [] },
    accounts: { listByUser: async () => [] },
    transactions: {
      listByUserPeriod: async () => rows,
      searchByUser: async () => rows,
    },
    exchangeRates: {},
  } as unknown as Parameters<typeof listRecurringCandidates>[0]
}

test("La lista avisa de un posible arriendo y el selector pide confirmar solo el cargo de la misma cuenta", async () => {
  const deps = fixture()
  const [item] = await listRecurringView(deps, "me", now)
  assert.equal(item.possiblePayment, true)
  assert.equal(item.currentPeriodPaid, false)
  const { items } = await listRecurringCandidates(deps, "me", rent.id, {}, now)
  assert.deepEqual(
    items.map((t) => [t.id, t.requiresConfirmation]),
    [["payment", true]]
  )
})
test("Una vez pagado el período, la recurrente deja de sugerir el cargo", async () => {
  const [item] = await listRecurringView(
    fixture(true),
    "me",
    new Date("2026-12-05T15:00:00Z")
  )
  assert.equal(item.nextExecution.slice(0, 10), "2027-01-05")
  assert.equal(item.currentPeriodPaid, true)
  assert.ok(!item.possiblePayment)
})

test("Una página de cargos de otra cuenta no esconde el posible pago", async () => {
  const deps = fixture()
  const other = Array.from({ length: 50 }, (_, i) => ({
    ...payment,
    accountId: "cash",
    id: String(i),
  }))
  deps.transactions.searchByUser = async (_, filters) =>
    filters.offset ? [payment] : other
  const { items } = await listRecurringCandidates(deps, "me", rent.id, {}, now)
  assert.deepEqual(
    items.map((t) => t.id),
    [payment.id]
  )
})
