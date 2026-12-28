import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import assert from "node:assert/strict"
import { Money } from "../../domain/finance/money.ts"
import type {
  CategoryLimit,
  Transaction,
} from "../../domain/finance/finance.domain.ts"
import type {
  InstallmentPlan,
  InstallmentPlanRepository,
} from "../../domain/finance/installment.domain.ts"
import type { PeriodMode } from "../../../shared/billing-cycle.ts"
import type {
  RecurringTemplate,
  RecurringTemplateRepository,
} from "../../domain/finance/recurring.domain.ts"
import {
  getBudgetView,
  getCategoryDetail,
  getMonthlySummary,
  getPreviousMonthDebt,
} from "./finance-read.ts"
import { inRange } from "./budget-formulas.ts"
import { getPeriodPlan } from "./plan-period-use-case.ts"

function fixture(mode: PeriodMode) {
  const categories = [
    { id: "plan", type: "expense" },
    { id: "sin-tope", type: "expense" },
    { id: "ingreso", type: "income" },
  ].map((c) => ({
    ...c,
    userId: "u1",
    name: c.id,
    icon: null,
    color: null,
    description: null,
    paceEnabled: true,
  }))
  const limits: CategoryLimit[] = [
    {
      id: "l1",
      categoryId: "plan",
      year: 2026,
      month: 9,
      limit: Money.of(100000, "CLP"),
    },
  ]
  const movement = (
    id: string,
    categoryId: string | null,
    amount: number,
    over: Partial<Transaction> = {}
  ): Transaction => ({
    id,
    userId: "u1",
    accountId: "a1",
    categoryId,
    date: new Date("2026-10-10T00:00:00Z"),
    description: id,
    amount: Money.of(amount, "CLP"),
    direction: "debit",
    status: "confirmed",
    isInternal: false,
    externalId: null,
    creditKind: over.direction === "credit" ? "income" : null,
    ...over,
  })
  const txs = [
    movement("incluido", "plan", 10000),
    movement("sin-presupuesto", "sin-tope", 20000),
    movement("sin-categoria", null, 30000),
    movement("pendiente-incluido", "plan", 4000, { status: "pending" }),
    movement("pendiente-excluido", "sin-tope", 50000, { status: "pending" }),
    movement("interno", "plan", 60000, { isInternal: true }),
    movement("reversado", "plan", 70000, { status: "reversed" }),
    movement("duplicado", "plan", 80000, { status: "duplicated" }),
    movement("ingreso", "ingreso", 90000, { direction: "credit" }),
    movement("fuera", "plan", 100000, {
      date: new Date("2026-11-10T00:00:00Z"),
    }),
  ]
  const deps = {
    accounts: {
      async listByUser() {
        return []
      },
    },
    categories: {
      async findById(id: string) {
        return categories.find((c) => c.id === id) ?? null
      },
      async listByUser() {
        return categories
      },
      async listLimitsByUser() {
        return limits
      },
    },
    transactions: {
      async listByCategoryPeriod(
        _userId: string,
        categoryId: string,
        range: { start: string; end: string }
      ) {
        return txs.filter((t) => t.categoryId === categoryId && inRange(t.date, range))
      },
      async listByUserPeriod(
        _userId: string,
        range: { start: string; end: string }
      ) {
        return txs.filter((t) => inRange(t.date, range))
      },
    },
    monthlyBudgets: {
      async listByUser() {
        return [
          {
            id: "mes",
            userId: "u1",
            year: 2026,
            month: 9,
            globalLimit: Money.of(100000, "CLP"),
          },
        ]
      },
    },
    exchangeRates: {
      async clpPerUsdAt() {
        return 950
      },
    },
    budgetPeriod: {
      async get() {
        return { mode, overrides: {} }
      },
    },
  } as unknown as Parameters<typeof getBudgetView>[0]
  async function read() {
    const view = await getBudgetView(deps, "u1", 2026, 10)
    const summary = await getMonthlySummary(deps, "u1", 2026, 10)
    return { view, summary, dailyTotal: view.globalPace.daily.reduce((s, n) => s + n, 0) }
  }
  return { txs, limits, categories, deps, read }
}

function planConCompra(mode: PeriodMode) {
  const { txs, limits, deps } = fixture(mode)
  const compra = txs.find((t) => t.id === "sin-categoria")!
  const ingreso = txs.find((t) => t.id === "ingreso")!
  ingreso.amount = Money.of(200_000, "CLP")
  txs.splice(0, txs.length, ingreso, compra)
  return { compra, limits, deps }
}

function planConRecurrente(mode: PeriodMode = "calendar", year = 2026) {
  const { txs, deps } = fixture(mode)
  const ingreso = txs.find((t) => t.id === "ingreso")!
  const cobro = txs.find((t) => t.id === "incluido")!
  txs.splice(0, txs.length, ingreso)
  const internet: RecurringTemplate = {
    id: "internet", userId: "u1", accountId: "a1", categoryId: "plan",
    label: "Internet", description: "Internet", direction: "debit",
    baseAmount: Money.of(20_000, "CLP"), currency: "CLP", tolerancePct: 0,
    periodicity: "monthly", dayOfMonth: 5, startDate: new Date("2026-08-05"),
    endDate: null, isActive: true, url: null,
  }
  const templates = [internet]
  const recurring: Pick<
    RecurringTemplateRepository,
    "listActiveByUser" | "listByUser" | "findPeriodTransaction" | "materializePeriod"
  > = {
    listActiveByUser: async () => templates,
    listByUser: async () => templates,
    findPeriodTransaction: async (id, key) => {
      const tx = txs.find((t) => t.recurringTemplateId === id)
      return tx && key === `${year}-10` ? { ...tx, isManual: tx.externalId === null } : null
    },
    materializePeriod: async () => assert.fail("Leer el presupuesto no debe crear movimientos"),
  }
  deps.recurring = recurring as RecurringTemplateRepository
  function registrar(status: "pending" | "confirmed", date: string, amount = internet.baseAmount) {
    txs.push({
      ...cobro, status, date: new Date(date), amount,
      description: internet.description, recurringTemplateId: internet.id,
      externalId: status === "confirmed" ? "banco" : null,
    })
  }
  const octubre = (today: string) => getBudgetView(deps, "u1", year, 10, { today })
  const planificar = (today: string, month = 10) => getPeriodPlan({
    ...deps,
    balanceBuckets: { listByUser: async () => [] },
    installments: { listByUser: async () => [] },
  } as unknown as Parameters<typeof getPeriodPlan>[0], "u1", year, month, today)
  return { internet, templates, registrar, octubre, planificar, deps }
}

test("Una recurrente guardada con frecuencia semanal no impide ver el plan de Internet", async () => {
  const { internet, templates, planificar } = planConRecurrente("calendar", 2099)
  templates.push({
    ...internet,
    id: "antigua",
    periodicity: "weekly" as RecurringTemplate["periodicity"],
  })
  const plan = await planificar("2099-10-01")
  assert.deepEqual(plan.recurring.map((r) => r.id), [internet.id])
  assert.equal(plan.budgetCLP.committed, 20_000)
})

test("Al cambiar Internet de categoría, el detalle de la nueva no vuelve a reservar el pendiente de la anterior", async () => {
  const { internet, registrar, deps } = planConRecurrente("calendar", 2099)
  registrar("pending", "2099-10-05")
  internet.categoryId = "sin-tope"
  const repo = deps.recurring!
  repo.findPeriodTransactions = async (_userId, periods) =>
    Promise.all(periods.map(({ recurringTemplateId, periodKey }) =>
      repo.findPeriodTransaction(recurringTemplateId, periodKey)
    ))

  const anterior = await getCategoryDetail(deps, "u1", "plan", 2099, 10)
  const nueva = await getCategoryDetail(deps, "u1", "sin-tope", 2099, 10)
  assert.equal(anterior.committed, 20_000)
  assert.equal(nueva.committed, 0)
})

function internetAnualConPendienteMensual() {
  const caso = planConRecurrente("calendar", 2099)
  caso.internet.startDate = new Date("2098-10-05")
  caso.registrar("pending", "2099-10-05")
  caso.internet.periodicity = "yearly"
  return caso
}

test("Al adelantar el inicio quincenal, el pendiente de la primera quincena no cubre también la segunda", async () => {
  const { internet, registrar, deps, planificar } = planConRecurrente("calendar", 2099)
  internet.periodicity = "biweekly"
  internet.startDate = new Date("2099-10-01")
  registrar("pending", "2099-10-15")
  const repo = deps.recurring!
  const original = repo.findPeriodTransaction
  repo.findPeriodTransaction = async (id, key) =>
    key === "2099-Q00" ? original(id, "2099-10") : null
  const plan = await planificar("2099-10-01")
  assert.equal(plan.budgetCLP.committed, 60_000)
  assert.equal(plan.recurring.filter(r => r.transactionId).length, 1)
  assert.equal(plan.byCurrency.find(c => c.currency === "CLP")!.recurringExpenses.pending, 60_000)
})

test("El plan usa el importe del pendiente ya registrado aunque el valor de la plantilla haya cambiado", async () => {
  const { internet, planificar } = internetAnualConPendienteMensual()
  internet.baseAmount = Money.of(50_000, "CLP")
  const plan = await planificar("2099-10-01")
  assert.equal(plan.budgetCLP.committed, 20_000)
  assert.equal(plan.recurring[0].expectedAmount, 50_000)
  assert.equal(plan.recurring[0].amount, 20_000)
  assert.equal(plan.byCurrency.find(c => c.currency === "CLP")!.recurringExpenses.pending, 20_000)
})

test("Al pasar Internet de mensual a anual, el presupuesto reserva una sola vez el pendiente del mismo día", async () => {
  const { octubre } = internetAnualConPendienteMensual()
  const presupuesto = await octubre("2099-10-01")
  assert.equal(presupuesto.committed, 20_000)
  assert.equal(presupuesto.categories.find((c) => c.id === "plan")!.committed, 20_000)
})

test("Al pasar Internet de mensual a anual, el plan cuenta una sola vez el pendiente del mismo día", async () => {
  const { planificar } = internetAnualConPendienteMensual()
  const plan = await planificar("2099-10-01")
  const pesos = plan.byCurrency.find((c) => c.currency === "CLP")!
  assert.deepEqual(pesos.recurringExpenses, { expected: 20_000, done: 0, pending: 20_000 })
  assert.equal(plan.budgetCLP.committed, 20_000)
})

test("Una suscripción prevista en pesos y liquidada en dólares muestra ambas monedas sin inventar otro gasto", async () => {
  const { registrar, planificar } = planConRecurrente()
  registrar("confirmed", "2026-10-05", Money.of(19.5, "USD"))
  const plan = await planificar("2026-10-06")
  const [cobro] = plan.recurring
  assert.deepEqual([cobro.expectedAmount, cobro.expectedCurrency], [20_000, "CLP"])
  assert.deepEqual([cobro.amount, cobro.currency], [19.5, "USD"])
  assert.deepEqual(plan.byCurrency.find(c => c.currency === "CLP")!.recurringExpenses,
    { expected: 20_000, done: 0, pending: 0 })
  assert.deepEqual(plan.byCurrency.find(c => c.currency === "USD")!.recurringExpenses,
    { expected: 0, done: 19.5, pending: 0 })
  assert.equal(plan.budgetCLP.committed, 0)
})

test("Al planificar octubre cerrado, Internet sin movimiento no deja gastos pendientes ni reduce el cambio esperado", async () => {
  const { planificar } = planConRecurrente()
  const plan = await planificar("2026-11-01")
  const pesos = plan.byCurrency.find(c => c.currency === "CLP")!
  assert.equal(pesos.recurringExpenses.pending, 0)
  assert.equal(pesos.expectedNetChange, 0)
  assert.equal(plan.budgetCLP.committed, 0)
  assert.deepEqual(plan.recurring, [])
})

test("Un ingreso recurrente antiguo sin abono no proyecta dinero en un mes cerrado", async () => {
  const { internet, planificar } = planConRecurrente()
  internet.direction = "credit"
  const plan = await planificar("2026-11-01")
  const pesos = plan.byCurrency.find(c => c.currency === "CLP")!
  assert.equal(pesos.recurringIncome.pending, 0)
  assert.equal(pesos.expectedNetChange, 0)
})

test("Cambiar el vencimiento no reserva de nuevo en octubre un pendiente registrado en el ciclo siguiente", async () => {
  const { registrar, planificar } = planConRecurrente("card_cycle")
  registrar("pending", "2026-10-28")
  const octubre = await planificar("2026-10-01")
  assert.equal(octubre.budgetCLP.committed, 0)
  assert.equal(octubre.byCurrency.find(c => c.currency === "CLP")!.recurringExpenses.pending, 0)
  const noviembre = await planificar("2026-10-01", 11)
  assert.equal(noviembre.budgetCLP.committed, 40_000)
  assert.equal(noviembre.byCurrency.find(c => c.currency === "CLP")!.recurringExpenses.pending, 40_000)
})

test("Si Internet se genera después de leer los movimientos, compromete $20.000 una sola vez en ambas lecturas", async () => {
  const { deps, registrar, octubre } = planConRecurrente()
  const leer = deps.transactions.listByUserPeriod
  let generado = false
  deps.transactions.listByUserPeriod = async (userId, range) => {
    const movimientos = await leer(userId, range)
    if (!generado) registrar("pending", "2026-10-05")
    generado = true
    return movimientos
  }
  for (let i = 0; i < 2; i++) {
    const view = await octubre("2026-10-01")
    assert.equal(view.committed, 20_000)
    assert.equal(view.categories.find(c => c.id === "plan")!.committed, 20_000)
    assert.equal(view.spendable.amount, 70_000)
  }
})

for (const [currency, expected, paid] of [["CLP", 20_000, 19_500], ["USD", 20, 19.50]] as const) {
  test(`Al planificar octubre figura el importe real en ${currency} de Internet pagado en septiembre`, async () => {
    const { internet, registrar, planificar, deps } = planConRecurrente()
    internet.currency = currency
    internet.baseAmount = Money.of(expected, currency)
    registrar("confirmed", "2026-09-30", Money.of(paid, currency))
    let lecturas = 0
    const repo = deps.recurring!
    repo.findPeriodTransactions = async (userId, periods) => {
      lecturas++
      assert.equal(userId, "u1")
      assert.deepEqual(periods, [{ recurringTemplateId: internet.id, periodKey: "2026-10" }])
      return [await repo.findPeriodTransaction(internet.id, "2026-10")]
    }
    const plan = await planificar("2026-10-01")
    assert.equal(lecturas, 1)
    assert.deepEqual(plan.byCurrency.find(c => c.currency === currency)!.recurringExpenses,
      { expected, done: paid, pending: 0 })
    assert.equal(plan.byCurrency.find(c => c.currency !== currency)!.recurringExpenses.done, 0)
    assert.equal(plan.recurring[0].amount, paid)
    assert.equal(plan.recurring[0].currency, currency)
    assert.equal(plan.budgetCLP.spent, 0)
    assert.equal(plan.budgetCLP.committed, 0)
  })
}

for (const [periodo, hoy] of [["futuro", "2026-09-15"], ["actual", "2026-10-01"]]) {
  test(`En el mes ${periodo}, Internet aún sin movimiento reserva $20.000 del plan y de su categoría sin crear el cobro`, async () => {
    const { octubre, templates, internet } = planConRecurrente()
    templates.push(
      { ...internet, id: "terminada", endDate: new Date("2026-10-04") },
      { ...internet, id: "próxima", startDate: new Date("2026-10-06") }
    )
    const view = await octubre(hoy)
    const categoria = view.categories.find((c) => c.id === "plan")!
    assert.equal(view.spent, 0)
    assert.equal(view.committed, 20_000)
    assert.equal(categoria.used, 0)
    assert.equal(categoria.committed, 20_000)
    assert.equal(categoria.free, 80_000)
    assert.deepEqual(view.spendable, {
      amount: 70_000, margin: 70_000, plannedLeft: 80_000, limitedBy: "margin",
    })
  })
}

test("Al cerrar octubre desaparece la reserva sin movimiento, sin inventar un cobro en el pasado", async () => {
  const { octubre } = planConRecurrente()
  const cerrado = await octubre("2026-11-01")
  assert.equal(cerrado.committed, 0)
  assert.equal(cerrado.spent, 0)
  assert.equal(cerrado.spendable.amount, 90_000)
  assert.equal((await octubre("2026-10-01")).committed, 20_000)
})

for (const [estado, fecha, total] of [
  ["pending", "2026-10-05", 27_000],
  ["confirmed", "2026-09-30", 7_000],
] as const) {
  const caso = estado === "pending" ? "ya pendiente" : "pagado en septiembre"
  test(`Internet de octubre ${caso} no se duplica y sí se reserva el otro gasto sin movimiento`, async () => {
    const { registrar, octubre, templates, internet } = planConRecurrente()
    registrar(estado, fecha)
    templates.push({ ...internet, id: "luz", label: "Luz", description: "Luz", baseAmount: Money.of(7_000, "CLP") })
    const view = await octubre("2026-10-01")
    assert.equal(view.spent, 0)
    assert.equal(view.committed, total)
    assert.equal(view.categories.find((c) => c.id === "plan")!.committed, total)
    assert.equal(view.spendable.amount, 90_000 - total)
  })
}

test("El ciclo de tarjeta de octubre incluye el 25 de septiembre y el 5 de octubre, pero no el 25 de octubre", async () => {
  const { octubre, templates, internet } = planConRecurrente("card_cycle")
  templates.push(
    {
      ...internet, id: "luz", dayOfMonth: 25, endDate: new Date("2026-09-25"),
      baseAmount: Money.of(7_000, "CLP"),
    },
    {
      ...internet, id: "gas", dayOfMonth: 25, startDate: new Date("2026-10-25"),
      baseAmount: Money.of(9_000, "CLP"),
    }
  )
  const view = await octubre("2026-09-23")
  assert.equal(view.committed, 27_000)
  assert.equal(view.categories.find((c) => c.id === "plan")!.committed, 27_000)
  assert.equal(view.spendable.amount, 63_000)
})

for (const mode of ["calendar", "card_cycle"] as const) {
  test(`WDC-201: ${mode}, una compra de 30.000 deja 70.000 disponibles con tope, sin tope o sin categoría`, async () => {
    const { compra, deps } = planConCompra(mode)
    for (const categoryId of ["plan", "sin-tope", null]) {
      compra.categoryId = categoryId
      const view = await getBudgetView(deps, "u1", 2026, 10)
      assert.deepEqual(view.spendable, {
        amount: 70_000, margin: 170_000, plannedLeft: 70_000, limitedBy: "plan",
      }, `categoría: ${categoryId}`)
    }
  })

  test(`WDC-201: ${mode}, sin topes de categorías la compra sin categoría deja disponible todo el margen de 170.000`, async () => {
    const { limits, deps } = planConCompra(mode)
    limits.length = 0
    const { spendable } = await getBudgetView(deps, "u1", 2026, 10)
    assert.equal(spendable.margin, 170_000)
    assert.equal(spendable.amount, 170_000)
    assert.equal(spendable.limitedBy, "margin")
  })
}

for (const mode of ["calendar", "card_cycle"] as const) {
  test(`${mode}: resumen y presupuesto suman todo gasto real, las barras solo el de categorías con ritmo activo`, async () => {
    const { read } = fixture(mode)
    const { view, summary, dailyTotal } = await read()
    assert.equal(view.spent, 60000)
    assert.equal(summary.expense, 60000)
    assert.equal(dailyTotal, 30000, "10.000 con tope y 20.000 sin tope tienen ritmo")
    assert.equal(view.committed, 54000)
    assert.equal(view.globalLimit! - view.spent - view.committed, -14000)
    assert.equal(summary.income, 90000)
    assert.equal(view.categories.find((c) => c.id === "sin-tope")!.used, 20000)
    assert.equal(
      view.categories.find((c) => c.id === "sin-tope")!.committed,
      50000
    )
  })

  test(`${mode}: quitar o reasignar la categoría no cambia el gastado (WDC-171)`, async () => {
    const f = fixture(mode)
    for (const categoryId of [null, "sin-tope", "plan"]) {
      f.txs[0].categoryId = categoryId
      const result = await f.read()
      assert.equal(result.view.spent, 60000, `categoría ${categoryId}`)
      assert.equal(result.summary.expense, 60000, `categoría ${categoryId}`)
      assert.equal(result.dailyTotal, categoryId === null ? 20000 : 30000, `categoría ${categoryId}`)
    }
  })

  test(`${mode}: apagar el ritmo de una categoría solo retira sus gastos de la curva`, async () => {
    const f = fixture(mode)
    f.categories.find((c) => c.id === "plan")!.paceEnabled = false
    const { view, summary, dailyTotal } = await f.read()
    assert.equal(view.spent, 60000)
    assert.equal(summary.expense, 60000)
    assert.equal(dailyTotal, 20000, "solo queda la categoría sin tope con ritmo activo")
  })

  test(`${mode}: las cuotas pendientes comprometen el plan con o sin tope (WDC-171)`, async () => {
    const f = fixture(mode)
    const plan = (categoryId: string, amount: number): InstallmentPlan => ({
      id: categoryId,
      userId: "u1",
      kind: "card",
      accountId: "a1",
      categoryId,
      sourceTransactionId: null,
      description: "cuota",
      totalAmount: Money.of(amount, "CLP"),
      currency: "CLP",
      installmentsCount: 1,
      startDate: new Date("2026-10-15"),
      dayOfMonth: 15,
      tolerancePct: 10,
      completedAt: null,
      items: [
        {
          id: categoryId,
          index: 1,
          dueDate: new Date("2026-10-15"),
          amount: Money.of(amount, "CLP"),
          transactionId: null,
          paidOutsideApp: false,
        },
      ],
    })
    const plans = [plan("plan", 6000), plan("sin-tope", 8000)]
    f.deps.installments = {
      async listByUser() {
        return plans
      },
    } as unknown as InstallmentPlanRepository
    const { view } = await f.read()
    assert.equal(view.spent, 60000)
    assert.equal(view.committed, 68000)
    assert.equal(
      view.categories.find((c) => c.id === "sin-tope")!.committed,
      58000
    )
    f.txs[0].amount = Money.of(100000, "CLP")
    assert.equal(await getPreviousMonthDebt(f.deps, "u1", 2026, 11), 60000)
    plans[0].items[0].transactionId = "cuota-pagada"
    f.txs.push({ ...f.txs[0], id: "cuota-pagada", installmentItemId: "plan", amount: Money.of(6000, "CLP"), date: new Date("2026-10-15") })
    assert.equal(await getPreviousMonthDebt(f.deps, "u1", 2026, 11), 66000)
  })

  test(`${mode}: poner tope cero no retira gastos ni comprometidos (WDC-171)`, async () => {
    const f = fixture(mode)
    f.limits.push({
      id: "cero",
      categoryId: "plan",
      year: 2026,
      month: 10,
      limit: Money.zero("CLP"),
    })
    let result = await f.read()
    assert.equal(result.view.spent, 60000)
    assert.equal(result.view.committed, 54000)
    assert.equal(result.summary.expense, 60000)
    assert.equal(result.dailyTotal, 30000)
    f.limits[1].limit = Money.of(100000, "CLP")
    result = await f.read()
    assert.equal(result.view.spent, 60000)
    assert.equal(result.view.committed, 54000)
    assert.equal(result.summary.expense, 60000)
    assert.equal(result.dailyTotal, 30000)
  })

  test(`${mode}: el exceso cuenta completo y la deuda siguiente incluye gastos sin tope (WDC-171)`, async () => {
    const f = fixture(mode)
    f.txs[0].amount = Money.of(120000, "CLP")
    const { view, summary, dailyTotal } = await f.read()
    assert.equal(view.spent, 170000)
    assert.equal(summary.expense, 170000)
    assert.equal(dailyTotal, 140000)
    assert.equal(view.capsOverspend, 40000)
    assert.equal(view.monthOverspend, 70000)
    assert.equal(await getPreviousMonthDebt(f.deps, "u1", 2026, 11), 80000)
  })

  test(`${mode}: barras y resumen respetan el mismo rango y conversión USD`, async () => {
    const f = fixture(mode)
    f.txs[0].date = new Date("2026-09-25T00:00:00Z")
    f.txs[0].amount = Money.of(10, "USD")
    const { view, summary, dailyTotal } = await f.read()
    const converted = mode === "card_cycle" ? 9500 : 0
    assert.equal(view.spent, converted + 50000)
    assert.equal(summary.expense, converted + 50000)
    assert.equal(dailyTotal, converted + 20000)
  })
}


for (const mode of ["calendar", "card_cycle"] as const) {
  test(`${mode}: corriente y tarjeta participan juntas; el modo solo cambia fechas`, async () => {
    const { txs, read } = fixture(mode)
    const base = txs[0]
    txs.push({ ...base, id: "tarjeta", accountId: "credit-card", amount: Money.of(7000, "CLP") })
    txs.push({ ...base, id: "corriente-septiembre", accountId: "checking", date: new Date("2026-09-25T00:00:00Z"), amount: Money.of(3000, "CLP") })
    const result = await read()
    const expected = (mode === "calendar" ? 17000 : 20000) + 50000
    assert.equal(result.view.spent, expected)
    assert.equal(result.summary.expense, expected)
  })
}

type PlanDelPeriodo = Awaited<ReturnType<typeof getPeriodPlan>>
function restriccionesDetalle(
  { recurring, byCurrency }: { recurring: { currency: string; direction: string; status: string; amount: number }[]
    byCurrency: { currency: string; recurringExpenses: { pending: number } }[] }
) {
  return byCurrency.filter(({ currency, recurringExpenses }) => recurringExpenses.pending !== recurring
    .filter((r) => r.currency === currency && r.direction === "debit" && r.status !== "pagado")
    .reduce((sum, r) => sum + r.amount, 0)
  ).map((c) => `el detalle no suma lo pendiente en ${c.currency}`)
}

test("Modelo · los recurrentes sin pagar del detalle suman lo pendiente del período", () => {
  const byCurrency = [{ currency: "CLP", recurringExpenses: { pending: 30 } }]
  const fila = { currency: "CLP", direction: "debit", status: "esperado", amount: 30 }
  if (!isDeepStrictEqual(restriccionesDetalle({ recurring: [fila, { ...fila, status: "pagado" }], byCurrency }), []))
    throw new Error("lo pagado no cuenta")
  if (!isDeepStrictEqual(restriccionesDetalle({ recurring: [], byCurrency }), ["el detalle no suma lo pendiente en CLP"]))
    throw new Error("falta la fila de 30")
})

test("Un cobro pendiente de una recurrente pausada también aparece en el detalle del período", async () => {
  for (const isActive of [true, false]) {
    const { internet, registrar, planificar } = planConRecurrente("calendar", 2099)
    internet.isActive = isActive
    registrar("pending", "2099-10-05")
    const plan: PlanDelPeriodo = await planificar("2099-10-01")
    assert.deepEqual(restriccionesDetalle(plan), [], `activa: ${isActive}`)
    assert.equal(plan.byCurrency.find((c) => c.currency === "CLP")!.recurringExpenses.pending, 20_000)
    assert.equal(plan.recurring.length, 1)
  }
})
