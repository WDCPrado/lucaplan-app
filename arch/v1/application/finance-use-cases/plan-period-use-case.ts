// Planificación de un período (actual o futuro), SOLO LECTURA: junta lo que se espera que entre y
// salga —ingresos, recurrentes, cuotas y movimientos confirmados con fecha futura— separado por
// moneda, junto a la posición de hoy (caja, sobregiro, tarjetas). No escribe nada: no materializa
// comprometidos, no crea movimientos ni toca saldos.
//
// Sin doble conteo: una recurrente o cuota ya pagada se informa como pagada y no suma a lo
// pendiente; un movimiento confirmado que paga una recurrente o una cuota, o un abono de ingreso, no
// vuelve a sumarse como "movimiento futuro". El ingreso es el del plan (`planIncome`): lo que ya
// entró más lo esperado de los ingresos programados que aún no llegan (pendiente). El presupuesto se
// informa como TOPE, nunca como gasto extra.
import type {
  AccountRepository,
  BalanceBucketRepository,
  BankRepository,
  CategoryRepository,
  MonthlyBudgetRepository,
  TransactionRepository,
} from "../../domain/finance/finance.domain.ts"
import { visibleAccounts } from "../../domain/finance/finance.domain.ts"
import type { RecurringTemplateRepository } from "../../domain/finance/recurring.domain.ts"
import {
  isSettled,
  type InstallmentPlanRepository,
} from "../../domain/finance/installment.domain.ts"
import type { ExchangeRateProvider } from "../../domain/finance/exchange.domain.ts"
import type { BudgetPeriodRepository } from "../../domain/finance/budget-period.domain.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import type { PeriodRange } from "../../../shared/billing-cycle.ts"
import { todayKey } from "../../../shared/today.ts"
import { currentBudgetPeriod, rangeOf, scopeBudgetPeriod } from "./budget-period-use-cases.ts"
import { inRange, isPlanIncome, planIncome } from "./budget-formulas.ts"
import { expectedAt, type IncomeSourceRepository } from "../../domain/finance/income-source.domain.ts"
import { getBudgetView, listInstallmentsView, readPeriodFlows } from "./finance-read.ts"

const CURRENCIES: CurrencyCode[] = ["CLP", "USD"]

import { currencyPositions } from "./financial-position.ts"
export { currencyPositions } from "./financial-position.ts"
export type { CurrencyPosition } from "./financial-position.ts"

type PlanDeps = {
  accounts: AccountRepository
  banks: BankRepository
  balanceBuckets: BalanceBucketRepository
  categories: CategoryRepository
  monthlyBudgets: MonthlyBudgetRepository
  transactions: TransactionRepository
  recurring: RecurringTemplateRepository
  installments: InstallmentPlanRepository
  exchangeRates: ExchangeRateProvider
  reimbursements?: Parameters<typeof getBudgetView>[0]["reimbursements"]
  budgetPeriod?: BudgetPeriodRepository
  incomeSources?: IncomeSourceRepository
}

type Flow = { expected: Money; done: Money; pending: Money }
const flow = (c: CurrencyCode): Flow => ({
  expected: Money.zero(c),
  done: Money.zero(c),
  pending: Money.zero(c),
})
const flowDTO = (f: Flow) => ({
  expected: f.expected.toMajor(),
  done: f.done.toMajor(),
  pending: f.pending.toMajor(),
})

export async function getPeriodPlan(
  deps: PlanDeps,
  userId: string,
  year: number,
  month: number,
  today = todayKey(),
  preloaded?: ReturnType<typeof readPeriodFlows>
) {
  deps = await scopeBudgetPeriod(deps, userId)
  const range = await rangeOf(deps, userId, year, month)
  const flows = preloaded ?? readPeriodFlows(deps, userId, range, true)
  const [accounts, buckets, budget, { plans, txs, netTxs, periods, sources }] = await Promise.all([
    deps.accounts.listByUser(userId),
    deps.balanceBuckets.listByUser(userId),
    getBudgetView(deps, userId, year, month, { today }, flows),
    flows,
  ])
  const byCurrency = new Map(
    CURRENCIES.map((c) => [
      c,
      {
        income: flow(c),
        recurringDebit: flow(c),
        recurringCredit: flow(c),
        installments: flow(c),
        futureDebit: Money.zero(c),
        futureCredit: Money.zero(c),
        unconfirmedDebit: Money.zero(c),
        unconfirmedCredit: Money.zero(c),
      },
    ])
  )
  const totals = (c: CurrencyCode) => byCurrency.get(c)!

  // Solo las fuentes programadas generan expectativa. Los abonos sueltos sí cuentan como recibidos.
  const incomeRows: {
    id: string
    description: string
    accountId: string | null
    date: string
    amount: number
    currency: CurrencyCode
    status: "registrado" | "esperado"
    incomeSourceId: string | null
  }[] = []
  for (const c of CURRENCIES) {
    const plan = planIncome(netTxs, range, c, sources, today)
    totals(c).income.expected = plan.expected
    totals(c).income.done = plan.received
    totals(c).income.pending = plan.closed ? Money.zero(c) : plan.pending
    if (plan.closed) continue
    for (const s of plan.sources) {
      // En un ciclo con dos vencimientos se cubre primero el más antiguo.
      let paid = s.received
      for (const day of s.occurrences) {
        const due = expectedAt(s.source, day).subtract(paid)
        paid = due.isNegative ? due.negate() : Money.zero(c)
        if (!due.isPositive) continue
        incomeRows.push({
          id: s.source.id,
          description: s.source.name,
          accountId: null,
          date: day,
          amount: due.toMajor(),
          currency: c,
          status: "esperado",
          incomeSourceId: s.source.id,
        })
      }
    }
  }
  for (const t of netTxs)
    if (isPlanIncome(t) && inRange(t.date, range))
      incomeRows.push({
        id: t.id,
        description: t.description,
        accountId: t.accountId,
        date: t.date.toISOString().slice(0, 10),
        amount: t.amount.toMajor(),
        currency: t.amount.currency,
        status: "registrado",
        incomeSourceId: t.incomeSourceId ?? null,
      })

  // Recurrentes: cada período cuya fecha de ejecución cae en el rango, con su estado real.
  const recurringRows = []
  for (const { template, key, executes, periodTx } of periods) {
    if (!periodTx && range.end < today) continue
    const paid = periodTx?.status === "confirmed"
    const amount = periodTx?.amount ??
      (periodTx && txs.find(t => t.id === periodTx.id)?.amount) ?? template.baseAmount
    const side = template.direction === "debit" ? "recurringDebit" : "recurringCredit"
    const planned = totals(template.currency)[side]
    planned.expected = planned.expected.add(template.baseAmount)
    const actual = totals(amount.currency)[side]
    if (paid) actual.done = actual.done.add(amount)
    else actual.pending = actual.pending.add(amount)
    recurringRows.push({
      id: template.id,
      label: template.label,
      direction: template.direction,
      periodKey: key,
      date: executes.toISOString().slice(0, 10),
      expectedAmount: template.baseAmount.toMajor(),
      expectedCurrency: template.currency,
      amount: amount.toMajor(),
      currency: amount.currency,
      status: paid ? "pagado" : periodTx ? "por_cobrar" : "esperado",
      transactionId: periodTx?.id ?? null,
    })
  }

  // Cuotas que vencen en el rango.
  const txById = new Map(txs.map((t) => [t.id, t]))
  const installmentRows = []
  for (const plan of plans) {
    for (const item of plan.items) {
      if (!inRange(item.dueDate, range)) continue
      const t = totals(plan.currency).installments
      t.expected = t.expected.add(item.amount)
      const paidTx = item.transactionId
        ? txById.get(item.transactionId) ?? await deps.transactions.findById(item.transactionId)
        : null
      const paid = paidTx?.amount ?? item.amount
      if (isSettled(item)) {
        const actual = totals(paid.currency).installments
        actual.done = actual.done.add(paid)
      } else t.pending = t.pending.add(item.amount)
      installmentRows.push({
        planId: plan.id,
        projected: !!plan.projected,
        itemId: item.id,
        description: plan.description,
        index: item.index,
        installmentsCount: plan.installmentsCount,
        dueDate: item.dueDate.toISOString().slice(0, 10),
        amount: item.amount.toMajor(),
        currency: plan.currency,
        paidAmount: paidTx?.amount.toMajor() ?? null,
        status: item.transactionId
          ? "pagada"
          : item.paidOutsideApp
            ? "pagada_fuera_de_la_app"
            : "pendiente",
        transactionId: item.transactionId,
      })
    }
  }

  // Un pendiente generado antes de cambiar el vencimiento conserva su fecha original.
  const represented = new Set(recurringRows.map(row => row.transactionId))
  for (const t of txs) {
    // Ya agregado a income arriba: no repetir como crédito futuro.
    if (isPlanIncome(t) || t.isInternal || t.installmentItemId) continue
    const c = totals(t.amount.currency)
    if (t.recurringTemplateId) {
      if (t.status === "pending" && !represented.has(t.id)) {
        const flow = t.direction === "debit" ? c.recurringDebit : c.recurringCredit
        flow.expected = flow.expected.add(t.amount)
        flow.pending = flow.pending.add(t.amount)
      }
      continue
    }
    if (t.status === "confirmed" && t.date.toISOString().slice(0, 10) > today) {
      if (t.direction === "debit") c.futureDebit = c.futureDebit.add(t.amount)
      else c.futureCredit = c.futureCredit.add(t.amount)
    } else if (t.status === "pending") {
      if (t.direction === "debit")
        c.unconfirmedDebit = c.unconfirmedDebit.add(t.amount)
      else c.unconfirmedCredit = c.unconfirmedCredit.add(t.amount)
    }
  }

  return {
    period: { year, month, range, today },
    notice:
      "Solo lectura: planificar no crea movimientos, no registra pagos ni cambia saldos. CLP y USD van separados y no se suman. El presupuesto es un tope del mes, no un gasto adicional. La línea de sobregiro y el cupo de tarjeta no son caja.",
    positionToday: currencyPositions(visibleAccounts(accounts), buckets),
    byCurrency: CURRENCIES.map((currency) => {
      const c = totals(currency)
      // Cambio esperado por lo que AÚN falta: ingresos y cobros pendientes menos lo que falta pagar.
      const expectedNetChange = c.income.pending
        .add(c.recurringCredit.pending)
        .add(c.futureCredit)
        .subtract(c.recurringDebit.pending)
        .subtract(c.installments.pending)
        .subtract(c.futureDebit)
      return {
        currency,
        income: flowDTO(c.income),
        recurringExpenses: flowDTO(c.recurringDebit),
        recurringIncome: flowDTO(c.recurringCredit),
        installments: flowDTO(c.installments),
        futureConfirmed: {
          debit: c.futureDebit.toMajor(),
          credit: c.futureCredit.toMajor(),
        },
        unconfirmedMovements: {
          debit: c.unconfirmedDebit.toMajor(),
          credit: c.unconfirmedCredit.toMajor(),
        },
        expectedNetChange: expectedNetChange.toMajor(),
      }
    }),
    budgetCLP: {
      notice:
        "Tope en CLP; los gastos en USD entran convertidos de forma referencial con el dólar de su fecha",
      globalLimit: budget.globalLimit,
      income: budget.income,
      incomeProgress: budget.incomeProgress,
      allocated: budget.allocated,
      remainingToAllocate: budget.remainingToAllocate,
      spent: budget.spent,
      reimbursementAdjustment: budget.reimbursementAdjustment,
      committed: budget.committed,
      capsOverspend: budget.capsOverspend,
      monthOverspend: budget.monthOverspend,
      categories: budget.categories
        .filter((cat) => cat.inPlan)
        .map((cat) => ({
          id: cat.id,
          name: cat.name,
          limit: cat.limit,
          used: cat.used,
          committed: cat.committed,
          available: cat.available,
        })),
    },
    incomes: incomeRows,
    recurring: recurringRows,
    installments: installmentRows,
  }
}


export type CurrencyAmount = { currency: CurrencyCode; amount: number }

export type RecurringPeriodDTO = {
  total: number
  paid: number
  nextPending: string | null
  lastCharge: string | null
}

export type PeriodCommitmentsDTO = {
  range: PeriodRange
  recurring: Record<string, RecurringPeriodDTO>
  recurringPending: CurrencyAmount[]
  installments: CurrencyAmount[]
  projected: CurrencyAmount[]
  billedBefore: CurrencyAmount[]
  overdueBefore: CurrencyAmount[]
  debt: CurrencyAmount[]
}

function recurringOccurrences(
  { periods, txs }: Pick<Awaited<ReturnType<typeof readPeriodFlows>>, "periods" | "txs">
): Record<string, RecurringPeriodDTO> {
  const day = (d: Date) => d.toISOString().slice(0, 10)
  const occurrences = periods.map(({ template, executes, periodTx }) => ({
    id: template.id,
    due: day(periodTx?.status === "pending" ? periodTx.date : executes),
    charged: periodTx?.status === "confirmed" ? day(periodTx.date) : null,
  }))
  const represented = new Set(periods.map((p) => p.periodTx?.id))
  const loose = txs.filter((t) => t.recurringTemplateId && !represented.has(t.id))
  for (const t of loose.filter((t) => t.status === "pending"))
    occurrences.push({ id: t.recurringTemplateId!, due: day(t.date), charged: null })
  const scheduled = new Set(occurrences.map((o) => o.id))
  for (const t of loose.filter((t) => t.status === "confirmed" && !scheduled.has(t.recurringTemplateId!)))
    occurrences.push({ id: t.recurringTemplateId!, due: day(t.date), charged: day(t.date) })
  const out: Record<string, RecurringPeriodDTO> = {}
  for (const id of new Set(occurrences.map((o) => o.id))) {
    const own = occurrences.filter((o) => o.id === id)
    const charges = own.flatMap((o) => o.charged ?? []).sort()
    out[id] = {
      total: own.length,
      paid: charges.length,
      nextPending: own.filter((o) => !o.charged).map((o) => o.due).sort()[0] ?? null,
      lastCharge: charges.at(-1) ?? null,
    }
  }
  return out
}

const byCurrencyOf = (rows: { currency: string; amount: number }[]): CurrencyAmount[] =>
  CURRENCIES.map((currency) => ({
    currency,
    amount: rows
      .filter((r) => r.currency === currency)
      .reduce((sum, r) => sum.add(Money.of(r.amount, currency)), Money.zero(currency))
      .toMajor(),
  })).filter((r) => r.amount > 0)

export async function getPeriodCommitments(
  deps: PlanDeps,
  userId: string,
  today = todayKey()
): Promise<PeriodCommitmentsDTO> {
  deps = await scopeBudgetPeriod(deps, userId)
  const { year, month, range } = await currentBudgetPeriod(deps, userId, today)
  const flows = readPeriodFlows(deps, userId, range, true)
  const [plan, period, plans] = await Promise.all([
    getPeriodPlan(deps, userId, year, month, today, flows),
    flows,
    listInstallmentsView(deps, userId, new Date(`${today}T00:00:00.000Z`)),
  ])
  const before = (status: "billed" | "overdue") =>
    byCurrencyOf(plans.flatMap((p) => p.items
      .filter((i) => i.status === status && i.dueDate.slice(0, 10) < range.start)
      .map((i) => ({ currency: p.currency, amount: i.amount }))))
  return {
    range,
    recurring: recurringOccurrences(period),
    recurringPending: byCurrencyOf(plan.byCurrency.map((c) => ({
      currency: c.currency, amount: c.recurringExpenses.pending,
    }))),
    installments: byCurrencyOf(plan.byCurrency.map((c) => ({
      currency: c.currency, amount: c.installments.done + c.installments.pending,
    }))),
    projected: byCurrencyOf(plan.installments
      .filter((i) => i.projected)
      .map((i) => ({ currency: i.currency, amount: i.amount }))),
    billedBefore: before("billed"),
    overdueBefore: before("overdue"),
    debt: byCurrencyOf(plans
      .filter((p) => p.completedAt === null)
      .map((p) => ({ currency: p.currency, amount: p.outstanding }))),
  }
}
