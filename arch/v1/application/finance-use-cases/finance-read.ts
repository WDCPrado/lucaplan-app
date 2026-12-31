import { isDuplicateInstallmentPayment } from "./duplicate-installment-payment.ts"
import type {
  Account,
  AccountRepository,
  BalanceBucket,
  BalanceBucketRepository,
  BankRepository,
  Category,
  CategoryRepository,
  MonthlyBudgetRepository,
  Transaction,
  TransactionRepository,
  TransactionSearchFilters,
} from "../../domain/finance/finance.domain.ts"
import {
  NotOwnerError,
  CategoryNotFoundError,
  visibleAccounts,
} from "../../domain/finance/finance.domain.ts"
import {
  executionDateFor,
  hasEnded,
  periodKeyFor,
  periodsAround,
  periodIsWithinValidity,
  matchesTemplateText,
  isPossibleRecurringPayment,
  periodTransactionPaying,
  toleranceRange,
  RECURRING_MATCH_WINDOW_DAYS,
  InvalidRecurringTemplateError,
  RecurringTemplateNotFoundError,
  type RecurringTemplateRepository,
} from "../../domain/finance/recurring.domain.ts"
import {
  committedForMonth,
  replacesRecurringOccurrence,
  dueUnsettledItems,
  itemStatus,
  outstanding,
  progress,
  type InstallmentPlan,
  type InstallmentPlanRepository,
  type ItemStatus,
} from "../../domain/finance/installment.domain.ts"
import type { ExchangeRateProvider } from "../../domain/finance/exchange.domain.ts"
import { toClp } from "../../domain/finance/exchange.domain.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import {
  inRange,
  incomeOfPeriod,
  isPlanIncome,
  planIncome,
  computeCategoryUsage,
  computeCategoryCommitted,
  computeCategoryPace,
  categoryStatus,
  computeCapsOverspend,
  computeMonthOverspend,
  effectiveLimit,
  effectiveGlobalBudget,
  paceStatus,
  pacePeriod,
  remainingToAllocate,
  isInPlan,
  computeSpendable,
  computeGlobalPaceDaily,
} from "./budget-formulas.ts"
import { digitsKind, type DigitsKind } from "./email-source.ts"
import { recurringPeriods, withRecordedPending } from "./recurring-periods.ts"
import { netBudgetTransactions } from "./net-budget-transactions.ts"
import { calculateFinancialHealth } from "../../../../lib/financial-health.ts"
import type { PaceFrequency } from "../../domain/finance/pace.domain.ts"
import { closingDeficit, type BudgetPeriodRepository } from "../../domain/finance/budget-period.domain.ts"
import type { PeriodRange } from "../../../shared/billing-cycle.ts"
import { rangeOf, getBudgetPeriod, scopeBudgetPeriod, type BudgetPeriodDeps } from "./budget-period-use-cases.ts"
import { todayKey } from "../../../shared/today.ts"

import { accountCash, accountCustody, currencyPositions } from "./financial-position.ts"
import type { ThirdPartyFund, ThirdPartyFundRepository } from "../../domain/finance/third-party-fund.domain.ts"

const CLP = "CLP" as const

import type { IncomeSourceRepository } from "../../domain/finance/income-source.domain.ts"
import {
  compareReimbursement,
  sumMoney,
  type ReimbursementLink,
  type ReimbursementReadRepository,
} from "../../domain/finance/reimbursement.domain.ts"

type ReadDeps = {
  balanceBuckets?: BalanceBucketRepository
  thirdPartyFunds?: Pick<ThirdPartyFundRepository, "listByUser">
  incomeSources?: IncomeSourceRepository
  reimbursements?: Pick<ReimbursementReadRepository, "listForTransactions">
  recurring?: RecurringTemplateRepository
  installments?: InstallmentPlanRepository
  budgetPeriod?: BudgetPeriodRepository
  accounts: AccountRepository
  banks: BankRepository
  categories: CategoryRepository
  transactions: TransactionRepository
  monthlyBudgets: MonthlyBudgetRepository
  exchangeRates: ExchangeRateProvider
}

export type MonthlySummaryDTO = {
  activeCash: number
  inBank: number
  thirdPartyFunds: number
  unreflectedDeposits: number
  ownCash: number
  netPosition: number
  overdraftDebt: number
  creditCardDebts: { accountId: string; name: string; debt: number }[]
  income: number
  expense: number
  totalBudget: number
}

export type AccountDTO = {
  id: string
  bankId: string
  bankName: string
  name: string
  accountType: string
  currency: string
  balance: number
  color: string | null
  cardLast4: string | null
  digitsKind?: DigitsKind
  provider: string
  connectionMethod?: string | null
  lastSyncedAt: string | null
  reconciledUntil?: string | null
  buckets?: BucketDTO[]
  thirdParty?: { reserved: number; unreflected: number; inBank: number; ownCash: number; hiddenOverdraft: number }
}

export type BucketDTO = {
  kind: string
  currency: string
  limit: number
  used: number
  available: number
  asOf: string | null
}

export type TransactionDTO = {
  id: string
  accountId: string
  currency: string
  reimbursementCount?: number
  paidByThirdParty?: number
  duplicateInstallmentPayment?: boolean
  editable: boolean
  description: string
  amount: number
  direction: string
  date: string
  status: string
  isInternal?: boolean
  internalKind?: string
  creditKind?: string | null
  incomeSourceId?: string | null
  categoryId: string | null
  categoryName: string | null
  categoryIcon: string | null
  categoryColor: string | null
  remaining: number | null
  categoryLimit: number | null
  amountClp?: number | null
  recurringTemplateId?: string | null
  recurringIsActive?: boolean | null
  recurringEndDate?: string | null
  installmentItemId?: string | null
  installmentSourceCount?: number | null
  installmentForecast?: boolean
  installmentPlanId?: string | null
}

export type CategoryDTO = {
  id: string
  name: string
  type: string
  icon: string | null
  color: string | null
  description: string | null
  paceEnabled: boolean
  limit: number
  used: number
  committed: number
  available: number
  free: number
  inPlan: boolean
  status: string
  pace?: PaceDTO | null
}

export type PaceDTO = {
  frequency: PaceFrequency
  start: string
  end: string
  nextResetDate: string
  spent: number
  budget: number
  left: number
  status: "ok" | "alerta" | "excedido"
}

export type BudgetViewDTO = {
  categories: CategoryDTO[]
  incomeProgress?: { expected: number; received: number; pending: number }
  income: number
  spent: number
  reimbursementAdjustment?: number
  committed: number
  exchangeRateUnavailable: boolean
  globalLimit: number | null
  globalLimitFollowsIncome: boolean
  allocated: number
  remainingToAllocate: number | null
  capsOverspend: number
  monthOverspend: number
  spendable: SpendableDTO
  globalPace: GlobalPaceDTO
}

export type SpendableDTO = {
  amount: number
  margin: number
  plannedLeft: number
  limitedBy: "margin" | "plan"
}

export type GlobalPaceDTO = {
  budget: number
  daily: number[]
}

function txToDTO(
  t: Transaction,
  cat: Category | undefined,
  remaining: number | null,
  categoryLimit: number | null,
  editable: boolean,
  amountClp: number | null = null
): TransactionDTO {
  return {
    id: t.id,
    accountId: t.accountId,
    currency: t.amount.currency,
    editable,
    description: t.description,
    amount: t.amount.toMajor(),
    direction: t.direction,
    date: t.date.toISOString(),
    status: t.status,
    isInternal: t.isInternal,
    ...(t.internalKind && { internalKind: t.internalKind }),
    creditKind: t.creditKind ?? null,
    incomeSourceId: t.incomeSourceId ?? null,
    categoryId: t.categoryId,
    categoryName: cat?.name ?? null,
    categoryIcon: cat?.icon ?? null,
    categoryColor: cat?.color ?? null,
    remaining,
    categoryLimit,
    amountClp,
    recurringTemplateId: t.recurringTemplateId ?? null,
    installmentItemId: t.installmentItemId ?? null,
  }
}

async function clpView<T extends Pick<Transaction, "amount" | "date" | "direction">>(
  provider: ExchangeRateProvider,
  txs: T[]
): Promise<{ clpTxs: T[]; clpAmounts: (number | null)[]; rateUnavailable: boolean }> {
  const rates = await Promise.all(
    txs.map((t) =>
      t.amount.currency === "CLP"
        ? Promise.resolve(null)
        : provider.clpPerUsdAt(t.date)
    )
  )
  const converted = txs.map((t, i) => {
    if (t.amount.currency === "CLP") return t
    const rate = rates[i]
    return rate === null ? null : { ...t, amount: toClp(t.amount, rate) }
  })
  return {
    clpTxs: converted.filter(
      (t, i): t is T => t !== null && (t.direction === "debit" || txs[i].amount.currency === CLP)
    ),
    clpAmounts: txs.map((t, i) =>
      t.amount.currency === "CLP" ? null : converted[i]?.amount.toMajor() ?? null
    ),
    rateUnavailable: converted.some((t, i) => t === null && txs[i].direction === "debit"),
  }
}

function historicalRemaining(
  txs: Transaction[],
  limitOf: (categoryId: string) => Money | null
): Map<string, number> {
  const acc = new Map<string, Money>()
  const out = new Map<string, number>()
  for (let i = txs.length - 1; i >= 0; i--) {
    const t = txs[i]
    if (
      t.direction !== "debit" ||
      !t.categoryId ||
      t.status !== "confirmed" ||
      t.isInternal
    )
      continue
    const limit = limitOf(t.categoryId)
    if (!limit || t.amount.currency !== limit.currency) continue
    const spent = (acc.get(t.categoryId) ?? Money.zero(limit.currency)).add(
      t.amount
    )
    acc.set(t.categoryId, spent)
    out.set(t.id, limit.subtract(spent).toMajor())
  }
  return out
}

async function categoriesWithLimit(
  deps: { categories: CategoryRepository } & BudgetPeriodDeps,
  userId: string,
  year: number,
  month: number
): Promise<{ category: Category; limit: Money }[]> {
  const [cats, limits] = await Promise.all([
    deps.categories.listByUser(userId),
    deps.categories.listLimitsByUser(userId, (await getBudgetPeriod(deps, userId)).mode),
  ])
  return cats.map((category) => ({
    category,
    limit: effectiveLimit(limits, category.id, year, month),
  }))
}

function liquidityInPesos(accounts: Account[], buckets: BalanceBucket[], funds: ThirdPartyFund[]) {
  const checking = accounts.filter(a => a.accountType === "checking" && a.currency === CLP)
  const position = currencyPositions(accounts, buckets, funds).find(p => p.currency === CLP)!
  const custody = checking.map(a => accountCustody(a, buckets, funds))
  const total = (key: "reserved" | "unreflected") =>
    custody.reduce((sum, c) => sum.add(c[key]), Money.zero(CLP)).toMajor()
  const thirdPartyFunds = total("reserved")
  const unreflectedDeposits = total("unreflected")
  const { ownCash } = position
  return {
    activeCash: position.cash,
    inBank: Money.of(position.cash, CLP).add(Money.of(unreflectedDeposits, CLP)).toMajor(),
    thirdPartyFunds,
    unreflectedDeposits,
    ownCash,
    netPosition: ownCash - position.overdraftUsed,
    overdraftDebt: position.overdraftUsed,
  }
}

export async function getCurrentLiquidity(
  deps: Pick<ReadDeps, "accounts" | "balanceBuckets" | "thirdPartyFunds">,
  userId: string
) {
  const [all, buckets, funds] = await Promise.all([
    deps.accounts.listByUser(userId),
    deps.balanceBuckets?.listByUser(userId) ?? [],
    deps.thirdPartyFunds?.listByUser(userId) ?? [],
  ])
  const accounts = visibleAccounts(all)
  const byAccount = Map.groupBy(buckets, b => b.accountId)
  return {
    ...liquidityInPesos(accounts, buckets, funds),
    rows: accounts.flatMap(account => {
      const { inBank, overdraftDebt, thirdPartyFunds } =
        liquidityInPesos([account], byAccount.get(account.id) ?? [], funds)
      if (!inBank && !overdraftDebt && !thirdPartyFunds) return []
      return [{ id: account.id, name: account.name, inBank, overdraftDebt, thirdPartyFunds }]
    }),
  }
}

export type LiquidityDTO = Awaited<ReturnType<typeof getCurrentLiquidity>>

export async function getMonthlySummary(
  deps: ReadDeps,
  userId: string,
  year: number,
  month: number,
  today = todayKey()
): Promise<MonthlySummaryDTO> {
  deps = await scopeBudgetPeriod(deps, userId)
  const accounts = visibleAccounts(await deps.accounts.listByUser(userId))
  const range = await rangeOf(deps, userId, year, month)
  const [txs, sources] = await Promise.all([
    deps.transactions.listByUserPeriod(userId, range),
    deps.incomeSources?.listByUser(userId) ?? [],
  ])
  const withLimit = await categoriesWithLimit(deps, userId, year, month)
  const netTxs = await netBudgetTransactions(deps, userId, txs)
  const { clpTxs } = await clpView(deps.exchangeRates, netTxs)

  const expense = clpTxs
    .filter(
      (t) =>
        t.direction === "debit" &&
        t.amount.currency === CLP &&
        t.status === "confirmed" &&
        !t.isInternal
    )
    .reduce((s, t) => s.add(t.amount), Money.zero(CLP))

  const [buckets, funds] = await Promise.all([
    deps.balanceBuckets?.listByUser(userId) ?? [],
    deps.thirdPartyFunds?.listByUser(userId) ?? [],
  ])
  return {
    ...liquidityInPesos(accounts, buckets, funds),
    creditCardDebts: accounts.filter(a => a.accountType === "credit_card").map(a => ({
      accountId: a.id,
      name: a.name,
      debt: currencyPositions([a], buckets).find(p => p.currency === CLP)!.cardDebt,
    })).filter(d => d.debt > 0),
    income: incomeOfPeriod(netTxs, range, CLP, sources, today).toMajor(),
    expense: expense.toMajor(),
    totalBudget: withLimit
      .filter((x) => x.category.type === "expense")
      .reduce((s, x) => s.add(x.limit), Money.zero(CLP))
      .toMajor(),
  }
}

export async function listAccounts(
  deps: {
    accounts: AccountRepository
    banks: BankRepository
    balanceBuckets: BalanceBucketRepository
    thirdPartyFunds?: Pick<ThirdPartyFundRepository, "listByUser">
  },
  userId: string
): Promise<AccountDTO[]> {
  const [accounts, banks, allBuckets, funds] = await Promise.all([
    deps.accounts.listByUser(userId),
    deps.banks.listByUser(userId),
    deps.balanceBuckets.listByUser(userId),
    deps.thirdPartyFunds?.listByUser(userId) ?? [],
  ])
  const bankById = new Map(banks.map((b) => [b.id, b]))
  const bucketsByAccount = new Map<string, BucketDTO[]>()
  for (const b of allBuckets) {
    const arr = bucketsByAccount.get(b.accountId) ?? []
    arr.push({
      kind: b.kind,
      currency: b.currency,
      limit: b.limitAmount.toMajor(),
      used: b.used.toMajor(),
      available: b.available.toMajor(),
      asOf: b.asOf?.toISOString() ?? null,
    })
    bucketsByAccount.set(b.accountId, arr)
  }
  return visibleAccounts(accounts).map((a: Account): AccountDTO => {
    const bank = bankById.get(a.bankId)
    const custody = accountCustody(a, allBuckets, funds)
    const hasLine = allBuckets.some((b) => b.accountId === a.id && b.kind === "overdraft")
    const hiddenOverdraft = hasLine ? 0 : accountCash(a, allBuckets).overdraftUsed.toMajor()
    return {
      id: a.id,
      bankId: a.bankId,
      bankName: bank?.name ?? "",
      name: a.name,
      accountType: a.accountType,
      currency: a.currency,
      balance: a.balance.toMajor(),
      color: a.color,
      cardLast4: a.cardLast4,
      digitsKind: digitsKind({ ...a, externalRef: (a.externalId ?? "").replace(/\D/g, "") }),
      provider: a.provider,
      connectionMethod: bank?.connectionMethod ?? null,
      lastSyncedAt: bank?.lastSyncedAt?.toISOString() ?? null,
      reconciledUntil: a.reconciledUntil?.toISOString() ?? null,
      buckets: bucketsByAccount.get(a.id) ?? [],
      ...((custody.reserved.isPositive || custody.unreflected.isPositive) && {
        thirdParty: { reserved: custody.reserved.toMajor(), unreflected: custody.unreflected.toMajor(),
          inBank: custody.inBank.toMajor(), ownCash: custody.ownCash.toMajor(), hiddenOverdraft },
      }),
    }
  })
}

async function withReimbursementCounts(deps: ReadDeps, userId: string, rows: TransactionDTO[]): Promise<TransactionDTO[]> {
  const ids = rows.filter(t => !t.installmentForecast).map(t => t.id)
  if (!ids.length) return rows
  const links = await deps.reimbursements?.listForTransactions(userId, ids) ?? []
  const counts = new Map<string, number>()
  const paidByThirdParty = new Map(links.filter(link => link.thirdParty).map(link => [link.expenseId, link.amount]))
  for (const link of links) {
    if (link.thirdParty) continue
    counts.set(link.expenseId, (counts.get(link.expenseId) ?? 0) + 1)
    counts.set(link.creditId, (counts.get(link.creditId) ?? 0) + 1)
  }
  return rows.map(tx => ({ ...tx, reimbursementCount: counts.get(tx.id) ?? 0,
    ...(paidByThirdParty.has(tx.id) && { paidByThirdParty: paidByThirdParty.get(tx.id) }) }))
}

export async function listTransactions(
  deps: ReadDeps,
  userId: string,
  year: number,
  month: number
): Promise<TransactionDTO[]> {
  deps = await scopeBudgetPeriod(deps, userId)
  const range = await rangeOf(deps, userId, year, month)
  const raw = await deps.transactions.listByUserPeriod(userId, range)
  const plans = await deps.installments?.listByUser(userId) ?? []
  const filtered = filterInstallmentRecurringReservations(raw, [], plans)
  const { txs } = filtered
  const withLimit = await categoriesWithLimit(deps, userId, year, month)
  const accounts = await deps.accounts.listByUser(userId)
  const { clpAmounts } = await clpView(deps.exchangeRates, txs)
  const { clpTxs } = await clpView(deps.exchangeRates, await netBudgetTransactions(deps, userId, txs))
  const manual = new Set(
    accounts.filter((a) => a.provider === "manual").map((a) => a.id)
  )
  const catById = new Map(withLimit.map((x) => [x.category.id, x.category]))
  const limitById = new Map(withLimit.map((x) => [x.category.id, x.limit]))
  const remaining = historicalRemaining(
    clpTxs,
    (id) => limitById.get(id) ?? null
  )
  const dtos = txs
    .map((t, i) => ({ t, clp: clpAmounts[i] }))
    .filter(({ t }) => t.status !== "reversed" && t.status !== "duplicated")
    .map(({ t, clp }) =>
      txToDTO(
        t,
        t.categoryId ? catById.get(t.categoryId) : undefined,
        remaining.get(t.id) ?? null,
        t.categoryId ? (limitById.get(t.categoryId)?.toMajor() ?? null) : null,
        manual.has(t.accountId),
        clp
      )
    )
  const withState = await withRecurringState(deps, userId, dtos, txs)
  const forecast = installmentForecastRows(filtered.plans, range, catById)
  return withReimbursementCounts(deps, userId, [...forecast, ...withState].sort((a, b) =>
    b.date.localeCompare(a.date)
  ))
}

function installmentForecastRows(
  plans: InstallmentPlan[],
  range: PeriodRange,
  catById: Map<string, Category>
): TransactionDTO[] {
  const rows: TransactionDTO[] = []
  for (const plan of plans) {
    const cat = catById.get(plan.categoryId)
    for (const item of dueUnsettledItems(plan, range)) {
      rows.push({
        id: `forecast:${item.id}`,
        accountId: plan.accountId,
        currency: plan.currency,
        editable: false,
        description: `${plan.description}${plan.projected ? " · proyectada" : ""} · cuota ${item.index}/${plan.installmentsCount}`,
        amount: item.amount.toMajor(),
        direction: "debit",
        date: item.dueDate.toISOString(),
        status: "pending",
        isInternal: false,
        categoryId: plan.categoryId,
        categoryName: cat?.name ?? null,
        categoryIcon: cat?.icon ?? null,
        categoryColor: cat?.color ?? null,
        remaining: null,
        categoryLimit: null,
        installmentForecast: true,
        installmentItemId: item.id,
        installmentPlanId: plan.id,
      })
    }
  }
  return rows
}

async function withRecurringState(
  deps: {
    recurring?: RecurringTemplateRepository
    installments?: InstallmentPlanRepository
    transactions: TransactionRepository
    budgetPeriod?: BudgetPeriodRepository
  },
  userId: string,
  dtos: TransactionDTO[],
  transactions: Transaction[]
): Promise<TransactionDTO[]> {
  const hasRecurring = deps.recurring && dtos.some((d) => d.recurringTemplateId)
  const hasInstallments = deps.installments && dtos.length > 0
  if (!hasRecurring && !hasInstallments) return dtos

  const [templates, plans] = await Promise.all([
    hasRecurring ? deps.recurring!.listByUser(userId) : Promise.resolve([]),
    hasInstallments
      ? deps.installments!.listByUser(userId)
      : Promise.resolve([]),
  ])
  const byId = new Map(templates.map((t) => [t.id, t]))
  const sourceCount = new Map<string, number>()
  for (const p of plans)
    if (p.sourceTransactionId)
      sourceCount.set(p.sourceTransactionId, p.installmentsCount)

  const transactionById = new Map(transactions.map((t) => [t.id, t]))
  return Promise.all(
    dtos.map(async (d) => {
      const template = d.recurringTemplateId
        ? byId.get(d.recurringTemplateId)
        : undefined
      return {
        ...d,
        duplicateInstallmentPayment:
          !d.editable &&
          !!transactionById.get(d.id) &&
          (await isDuplicateInstallmentPayment(
            deps,
            userId,
            transactionById.get(d.id)!,
            plans
          )),
        recurringIsActive: template ? template.isActive : null,
        recurringEndDate: template?.endDate
          ? template.endDate.toISOString()
          : null,
        installmentSourceCount: sourceCount.get(d.id) ?? null,
      }
    })
  )
}

const TRIAGE_LIMIT = 50

export type UncategorizedDTO = {
  transactions: TransactionDTO[]
  hasMore: boolean
}

export async function listUncategorized(
  deps: {
    transactions: TransactionRepository
    accounts: AccountRepository
    budgetPeriod?: BudgetPeriodRepository
  },
  userId: string,
  year: number,
  month: number
): Promise<UncategorizedDTO> {
  const range = await rangeOf(deps, userId, year, month)
  const [txs, accounts] = await Promise.all([
    deps.transactions.searchByUser(userId, {
      uncategorized: true,
      from: new Date(`${range.start}T00:00:00Z`),
      to: new Date(`${range.end}T00:00:00Z`),
      limit: TRIAGE_LIMIT + 1,
    }),
    deps.accounts.listByUser(userId),
  ])
  const manual = new Set(
    accounts.filter((a) => a.provider === "manual").map((a) => a.id)
  )
  return {
    transactions: txs
      .slice(0, TRIAGE_LIMIT)
      .map((t) => txToDTO(t, undefined, null, null, manual.has(t.accountId))),
    hasMore: txs.length > TRIAGE_LIMIT,
  }
}

export async function getReimbursementLinks(
  deps: ReadDeps & { reimbursements: ReimbursementReadRepository },
  userId: string,
  id: string
) {
  const rows = await deps.reimbursements.listLinksForTransaction(userId, id)
  const links = await Promise.all(rows.map(async row => {
    const counterpartId = row.expenseId === id ? row.creditId : row.expenseId
    const transaction = await getLinkedTransactionDTO(deps, userId, counterpartId)
    return transaction
      ? { id: row.id, amount: row.amount, transaction, ...await conversionOf(deps, userId, row) }
      : null
  }))
  return { links: links.filter(link => link !== null) }
}

async function conversionOf(
  deps: ReadDeps & { reimbursements: ReimbursementReadRepository },
  userId: string,
  { expenseId, amount, creditAmount, conversion }: ReimbursementLink
) {
  if (!conversion || creditAmount === undefined) return {}
  const expense = await deps.transactions.findById(expenseId)
  if (!expense || expense.userId !== userId) return {}
  const { currency } = expense.amount
  const siblings = (await deps.reimbursements.listForTransactions(userId, [expenseId]))
    .filter(link => link.expenseId === expenseId)
  return {
    creditAmount,
    conversion: {
      ...conversion,
      ...compareReimbursement(
        Money.of(amount, currency), Money.of(creditAmount, currency === "CLP" ? "USD" : "CLP"), conversion.clpPerUsd
      ),
      expensePending: expense.amount.subtract(sumMoney(siblings.map(link => link.amount), currency)).toMajor(),
    },
  }
}

export async function getLinkedTransactionDTO(deps: ReadDeps, userId: string, transactionId: string): Promise<TransactionDTO | null> {
  const tx = await deps.transactions.findById(transactionId)
  if (!tx || tx.userId !== userId || tx.status !== "confirmed") return null
  const [cats, accounts] = await Promise.all([deps.categories.listByUser(userId), deps.accounts.listByUser(userId)])
  return (await searchResultDTOs(deps, userId, [tx], cats, accounts))[0] ?? null
}

export async function searchTransactions(
  deps: ReadDeps,
  userId: string,
  filters: TransactionSearchFilters
): Promise<TransactionDTO[]> {
  const [txs, cats, accounts] = await Promise.all([
    deps.transactions.searchByUser(userId, { ...filters, settledOnly: true }),
    deps.categories.listByUser(userId),
    deps.accounts.listByUser(userId),
  ])
  return searchResultDTOs(deps, userId, txs, cats, accounts)
}

export type TransactionPage = {
  items: TransactionDTO[]
  total: number
  page: number
  pageSize: number
}

export async function searchTransactionsPage(
  deps: ReadDeps,
  userId: string,
  filters: TransactionSearchFilters,
  page: number,
  pageSize: number
): Promise<TransactionPage> {
  const p = Number.isInteger(page) && page >= 1 ? page : 1
  const size =
    Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100
      ? pageSize
      : 20
  const where = { ...filters, settledOnly: true }
  const [txs, total, cats, accounts] = await Promise.all([
    deps.transactions.searchByUser(userId, {
      ...where,
      limit: size,
      offset: (p - 1) * size,
    }),
    deps.transactions.countByUser(userId, where),
    deps.categories.listByUser(userId),
    deps.accounts.listByUser(userId),
  ])
  const items = await searchResultDTOs(deps, userId, txs, cats, accounts)
  return { items, total, page: p, pageSize: size }
}

async function searchResultDTOs(
  deps: ReadDeps,
  userId: string,
  txs: Transaction[],
  cats: Category[],
  accounts: Account[]
): Promise<TransactionDTO[]> {
  const { clpAmounts } = await clpView(deps.exchangeRates, txs)
  const catById = new Map(cats.map((c) => [c.id, c]))
  const manual = new Set(
    accounts.filter((a) => a.provider === "manual").map((a) => a.id)
  )
  const dtos = txs.map((t, i) =>
    txToDTO(
      t,
      t.categoryId ? catById.get(t.categoryId) : undefined,
      null,
      null,
      manual.has(t.accountId),
      clpAmounts[i]
    )
  )
  return withReimbursementCounts(deps, userId, await withRecurringState(deps, userId, dtos, txs))
}

export type AmountBoundsDTO = { min: number; max: number }

export async function getAmountBounds(
  deps: { transactions: TransactionRepository },
  userId: string
): Promise<AmountBoundsDTO> {
  const b = await deps.transactions.amountBounds?.(userId)
  return b ?? { min: 0, max: 0 }
}

export async function readPeriodFlows(
  deps: ReadDeps,
  userId: string,
  range: PeriodRange,
  includeRecurring: boolean
) {
  const [txs, plans, sources, periods] = await Promise.all([
    deps.transactions.listByUserPeriod(userId, range),
    deps.installments?.listByUser(userId) ?? [],
    deps.incomeSources?.listByUser(userId) ?? [],
    includeRecurring ? recurringPeriods(deps.recurring, userId, range) : [],
  ])
  const filtered = filterInstallmentRecurringReservations(txs, withRecordedPending(periods, txs), plans)
  const netTxs = await netBudgetTransactions(deps, userId, filtered.txs)
  return { txs: filtered.txs, netTxs, plans: filtered.plans, sources, periods: filtered.periods }
}

export function filterInstallmentRecurringReservations(
  txs: Transaction[],
  periods: Awaited<ReturnType<typeof recurringPeriods>>,
  plans: InstallmentPlan[]
) {
  const replaced = (id: string | null | undefined, key: string | null | undefined) =>
    plans.some(plan => replacesRecurringOccurrence(plan, id, key))
  return {
    txs: txs.filter(t => t.status !== "pending" || !replaced(t.recurringTemplateId, t.periodKey)),
    periods: periods.filter(p => !replaced(p.template.id, p.key)),
    plans: plans.filter(plan => !plan.projected || !txs.some(t =>
      t.status === "confirmed" && !t.isInternal && t.direction === "debit" &&
      t.accountId === plan.accountId && t.amount.currency === plan.currency &&
      replacesRecurringOccurrence(plan, t.recurringTemplateId, t.periodKey)
    )),
  }
}

type PeriodFlows = Awaited<ReturnType<typeof readPeriodFlows>>

async function projectedCommitments(
  provider: ExchangeRateProvider,
  txs: Transaction[],
  plans: InstallmentPlan[],
  periods: PeriodFlows["periods"],
  range: PeriodRange
) {
  const ids = new Set(txs.map(t => t.id))
  const expenses = periods.flatMap(({ template, executes, periodTx }) => {
    if (template.direction !== "debit") return []
    if (periodTx && (periodTx.status !== "pending" || ids.has(periodTx.id))) return []
    return [{
      categoryId: periodTx?.categoryId ?? template.categoryId,
      amount: periodTx?.amount ?? template.baseAmount,
      date: executes,
      direction: template.direction,
    }]
  })
  const { clpTxs, rateUnavailable } = await clpView(provider, expenses)
  const byCategory = new Map<string, Money>()
  let total = Money.zero(CLP)
  function add(categoryId: string, amount: Money) {
    if (amount.isZero) return
    if (amount.currency === CLP) total = total.add(amount)
    const key = `${categoryId}:${amount.currency}`
    byCategory.set(key, (byCategory.get(key) ?? Money.zero(amount.currency)).add(amount))
  }
  for (const plan of plans) add(plan.categoryId, committedForMonth(plan, range))
  for (const expense of clpTxs) add(expense.categoryId, expense.amount)
  return {
    total,
    rateUnavailable,
    forCategory: (id: string, currency: CurrencyCode) =>
      byCategory.get(`${id}:${currency}`) ?? Money.zero(currency),
  }
}

export async function getBudgetView(
  deps: ReadDeps,
  userId: string,
  year: number,
  month: number,
  pace?: { frequency?: PaceFrequency; today: string },
  preloaded?: Promise<PeriodFlows>
): Promise<BudgetViewDTO> {
  deps = await scopeBudgetPeriod(deps, userId)
  const range = await rangeOf(deps, userId, year, month)
  const today = pace?.today ?? todayKey()
  const open = range.end >= today
  const { mode } = await getBudgetPeriod(deps, userId)
  const cycleAligned = mode === "card_cycle"
  const [withLimit, budgets, { txs, netTxs, plans, periods, sources }] = await Promise.all([
    categoriesWithLimit(deps, userId, year, month),
    deps.monthlyBudgets.listByUser(userId, mode),
    preloaded ?? readPeriodFlows(deps, userId, range, open),
  ])
  const [{ clpTxs: netBudgetTxs, rateUnavailable }, projected] = await Promise.all([
    clpView(deps.exchangeRates, netTxs),
    projectedCommitments(deps.exchangeRates, txs, plans, open ? periods : [], range),
  ])
  const plan = planIncome(netBudgetTxs, range, CLP, sources, today)
  const income = plan.total
  const incomeGoal = new Map<string, Money>()
  const addGoal = (categoryId: string | null, amount: Money) => {
    if (categoryId) incomeGoal.set(categoryId, (incomeGoal.get(categoryId) ?? Money.zero(CLP)).add(amount))
  }
  for (const s of plan.sources) addGoal(s.source.categoryId, s.contribution)
  for (const tx of plan.loose) addGoal(tx.categoryId, tx.amount)
  const computed = withLimit.map(({ category, limit: catLimit }) => {
    const direction = category.type === "income" ? "credit" : "debit"
    const limit =
      category.type === "income"
        ? (incomeGoal.get(category.id) ?? Money.zero(CLP))
        : catLimit
    const { used, available } = computeCategoryUsage(
      category.id,
      limit,
      netBudgetTxs,
      range,
      direction
    )
    const committed = computeCategoryCommitted(
      category.id, limit.currency, netBudgetTxs, range, direction
    ).add(projected.forCategory(category.id, limit.currency))
    const paceDTO =
      pace?.frequency &&
      category.type === "expense" &&
      category.paceEnabled &&
      limit.isPositive &&
      pace.today >= range.start &&
      pace.today <= range.end
        ? (() => {
            const p = computeCategoryPace(
              category.id,
              available.subtract(committed),
              netBudgetTxs,
              pace.today,
              pace.frequency,
              range,
              cycleAligned
            )
            const period = pacePeriod(pace.today, pace.frequency, range, cycleAligned)
            const nextReset = new Date(`${period.end}T00:00:00Z`)
            nextReset.setUTCDate(nextReset.getUTCDate() + 1)
            return {
              frequency: pace.frequency,
              ...period,
              nextResetDate: nextReset.toISOString().slice(0, 10),
              spent: p.spent.toMajor(),
              budget: p.budget.toMajor(),
              left: p.budget.subtract(p.spent).toMajor(),
              status: paceStatus(p.spent, p.budget),
            }
          })()
        : null
    return { category, limit, used, available, committed, paceDTO }
  })
  const hasPlan = computed.some((x) => x.category.type === "expense" && x.limit.isPositive)
  const categories = computed.map(
    ({
      category,
      limit,
      used,
      available,
      committed,
      paceDTO,
    }): CategoryDTO => ({
      id: category.id,
      name: category.name,
      type: category.type,
      icon: category.icon,
      color: category.color,
      description: category.description,
      paceEnabled: category.paceEnabled,
      limit: limit.toMajor(),
      used: used.toMajor(),
      committed: committed.toMajor(),
      available: available.toMajor(),
      free: available.subtract(committed).toMajor(),
      inPlan:
        hasPlan &&
        category.type === "expense" &&
        isInPlan({ limit: limit.toMajor(), used: used.toMajor(), committed: committed.toMajor() }),
      status:
        category.type === "income" ? "bueno" : categoryStatus(used, limit),
      pace: paceDTO,
    })
  )
  const recencyRank = new Map<string, number>()
  txs.forEach((t, i) => {
    if (t.categoryId && !recencyRank.has(t.categoryId))
      recencyRank.set(t.categoryId, i)
  })
  categories.sort((a, b) => {
    const byPace = Number(!!b.pace) - Number(!!a.pace)
    if (byPace !== 0) return byPace
    return (
      (recencyRank.get(a.id) ?? txs.length) -
      (recencyRank.get(b.id) ?? txs.length)
    )
  })
  const allocated = withLimit
    .filter((x) => x.category.type === "expense")
    .reduce((s, x) => s.add(x.limit), Money.zero(CLP))
  const globalBudget = effectiveGlobalBudget(budgets, year, month)
  const globalLimit = globalBudget?.globalLimit ?? null
  const remaining = remainingToAllocate(globalLimit, allocated)
  const isPlanDebit = (t: Transaction) =>
    t.direction === "debit" && !t.isInternal && t.amount.currency === CLP && inRange(t.date, range)
  const spent = netBudgetTxs
    .filter((t) => isPlanDebit(t) && t.status === "confirmed")
    .reduce((s, t) => s.add(t.amount), Money.zero(CLP))
  const committed = netBudgetTxs
    .filter((t) => isPlanDebit(t) && t.status === "pending")
    .reduce((s, t) => s.add(t.amount), projected.total)
  const reimbursementAdjustment = 0
  const spendable = computeSpendable({
    margin: calculateFinancialHealth({
      income: income.toMajor(), spent: spent.toMajor(), committed: committed.toMajor(), reimbursementAdjustment,
    }).balance,
    allocated: allocated.toMajor(),
    spent: spent.toMajor(),
    committed: committed.toMajor(),
  })
  const paceCategoryIds = new Set(computed.filter(({category}) => category.type === "expense" && category.paceEnabled).map(({category}) => category.id))
  const daily = computeGlobalPaceDaily(netBudgetTxs.filter(t => t.categoryId !== null && paceCategoryIds.has(t.categoryId)), range, CLP)
  return {
    categories,
    spendable,
    globalPace: { budget: spendable.amount + daily.reduce((a, b) => a + b, 0), daily },
    income: income.toMajor(),
    incomeProgress: {
      expected: plan.expected.toMajor(),
      received: plan.received.toMajor(),
      pending: plan.pending.toMajor(),
    },
    reimbursementAdjustment,
    spent: spent.toMajor(),
    committed: committed.toMajor(),
    globalLimit: globalLimit === null ? null : globalLimit.toMajor(),
    globalLimitFollowsIncome: globalBudget?.followsIncome === true,
    allocated: allocated.toMajor(),
    remainingToAllocate: remaining === null ? null : remaining.toMajor(),
    capsOverspend: computeCapsOverspend(
      computed.map(({ category, used, limit }) => ({
        type: category.type,
        used,
        limit,
      })),
      CLP
    ).toMajor(),
    monthOverspend: computeMonthOverspend(spent, globalLimit).toMajor(),
    exchangeRateUnavailable: rateUnavailable || projected.rateUnavailable,
  }
}

export async function getSpendByRange(
  deps: ReadDeps,
  userId: string,
  period: PeriodRange,
  parts: PeriodRange[] = [period]
): Promise<{ parts: { total: number; byCategory: Record<string, number> }[]; exchangeRateUnavailable: boolean }> {
  const txs = await deps.transactions.listByUserPeriod(userId, period)
  const { clpTxs, rateUnavailable } = await clpView(deps.exchangeRates, await netBudgetTransactions(deps, userId, txs))
  const categoryIds = [...new Set(clpTxs.flatMap((t) => t.categoryId ?? []))]
  return { exchangeRateUnavailable: rateUnavailable, parts: parts.map((range) => ({
    total: clpTxs
      .filter((t) =>
        t.direction === "debit" && t.status === "confirmed" && !t.isInternal &&
        t.amount.currency === CLP && inRange(t.date, range))
      .reduce((sum, t) => sum.add(t.amount), Money.zero(CLP))
      .toMajor(),
    byCategory: Object.fromEntries(categoryIds.map((id) => [
      id, computeCategoryUsage(id, Money.zero(CLP), clpTxs, range).used.toMajor(),
    ])),
  })) }
}

export async function getPreviousMonthDebt(
  deps: ReadDeps,
  userId: string,
  year: number,
  month: number,
  today = todayKey()
): Promise<number> {
  deps = await scopeBudgetPeriod(deps, userId)
  const prevYear = month === 1 ? year - 1 : year
  const prevMonth = month === 1 ? 12 : month - 1
  const previous = await getBudgetView(deps, userId, prevYear, prevMonth, { today })
  return closingDeficit(previous)
}

export type IncomeCreditDTO = {
  id: string
  date: string
  description: string
  amount: number
  currency: CurrencyCode
  accountName: string
  incomeSourceId: string | null
}

export async function listIncomeCredits(
  deps: {
    accounts: AccountRepository
    transactions: TransactionRepository
    budgetPeriod?: BudgetPeriodRepository
    reimbursements?: ReadDeps["reimbursements"]
  },
  userId: string,
  year: number,
  month: number
): Promise<IncomeCreditDTO[]> {
  deps = await scopeBudgetPeriod(deps, userId)
  const range = await rangeOf(deps, userId, year, month)
  const [txs, accounts] = await Promise.all([
    deps.transactions.listByUserPeriod(userId, range),
    deps.accounts.listByUser(userId),
  ])
  const accountName = new Map(accounts.map((a) => [a.id, a.name]))
  return (await netBudgetTransactions(deps, userId, txs))
    .filter((t) => isPlanIncome(t) && inRange(t.date, range))
    .map((t) => ({
      id: t.id,
      date: t.date.toISOString().slice(0, 10),
      description: t.description,
      amount: t.amount.toMajor(),
      currency: t.amount.currency,
      accountName: accountName.get(t.accountId) ?? "",
      incomeSourceId: t.incomeSourceId ?? null,
    }))
    .sort((a, b) => b.date.localeCompare(a.date))
}

export type RecurringDTO = {
  id: string
  label: string
  accountId: string
  accountName: string
  categoryId: string
  categoryName: string
  categoryIcon: string | null
  categoryColor: string | null
  direction: string
  baseAmount: number
  minAmount: number
  maxAmount: number
  currency: string
  tolerancePct: number
  periodicity: string
  dayOfMonth: number | null
  startDate: string
  endDate: string | null
  hasEnded: boolean
  isActive: boolean
  nextExecution: string
  possiblePayment?: boolean
  currentExecution: string | null
  currentPeriodPaid: boolean
  currentPeriodPaidManually: boolean
  url: string | null
}

export async function listRecurringView(
  deps: {
    recurring: RecurringTemplateRepository
    accounts: AccountRepository
    categories: CategoryRepository
    transactions?: Pick<TransactionRepository, "listByUserPeriod">
  },
  userId: string,
  now = new Date()
): Promise<RecurringDTO[]> {
  const today = new Date(`${todayKey(now)}T00:00:00.000Z`)
  const from = new Date(today)
  from.setUTCDate(from.getUTCDate() - RECURRING_MATCH_WINDOW_DAYS)
  const [templates, accounts, categories, recent] = await Promise.all([
    deps.recurring.listByUser(userId),
    deps.accounts.listByUser(userId),
    deps.categories.listByUser(userId),
    deps.transactions?.listByUserPeriod(userId, {
      start: from.toISOString().slice(0, 10), end: todayKey(now),
    }) ?? [],
  ])
  const accById = new Map(accounts.map((a) => [a.id, a]))
  const catById = new Map(categories.map((c) => [c.id, c]))
  return Promise.all(templates.map(async (t): Promise<RecurringDTO> => {
    const cat = catById.get(t.categoryId)
    const { min, max } = toleranceRange(t)
    const periodKey = periodKeyFor(t, today)
    const periodTx = periodTransactionPaying(
      t,
      periodKey,
      await deps.recurring.findPeriodTransaction(t.id, periodKey)
    )
    const paid = periodTx?.status === "confirmed"
    const thisPeriod = executionDateFor(t, periodKey)
    const overdue = !paid && periodsAround(t, today).some((p) => p.periodKey === periodKey)
    const next =
      (!paid && thisPeriod >= today) || overdue
        ? thisPeriod
        : executionDateFor(t, periodKeyFor(t, nextPeriodDate(t, today)))
    return {
      id: t.id,
      label: t.label,
      accountId: t.accountId,
      accountName: accById.get(t.accountId)?.name ?? "",
      categoryId: t.categoryId,
      categoryName: cat?.name ?? "",
      categoryIcon: cat?.icon ?? null,
      categoryColor: cat?.color ?? null,
      direction: t.direction,
      baseAmount: t.baseAmount.toMajor(),
      minAmount: min.toMajor(),
      maxAmount: max.toMajor(),
      currency: t.currency,
      tolerancePct: t.tolerancePct,
      periodicity: t.periodicity,
      dayOfMonth: t.dayOfMonth,
      startDate: t.startDate.toISOString(),
      endDate: t.endDate ? t.endDate.toISOString() : null,
      hasEnded: hasEnded(t, today),
      isActive: t.isActive,
      nextExecution: next.toISOString(),
      currentExecution: periodIsWithinValidity(t, thisPeriod) ? thisPeriod.toISOString() : null,
      possiblePayment: !paid &&
        recent.some(tx => isPossibleRecurringPayment(tx, t, periodKey, today)),
      currentPeriodPaid: paid,
      currentPeriodPaidManually: paid && periodTx.isManual,
      url: t.url,
    }
  }))
}

export type RecurringCandidateDTO = TransactionDTO & { requiresConfirmation?: boolean }

export async function listRecurringCandidates(
  deps: ReadDeps & { recurring: RecurringTemplateRepository },
  userId: string,
  id: string,
  filters: { days?: number; query?: string } = {},
  now = new Date()
): Promise<{ items: RecurringCandidateDTO[] }> {
  const template = await deps.recurring.findById(id)
  if (!template) throw new RecurringTemplateNotFoundError(id)
  if (template.userId !== userId) throw new NotOwnerError()
  const days = filters.days ?? RECURRING_MATCH_WINDOW_DAYS
  if (!Number.isInteger(days) || days < 1 || days > 365)
    throw new InvalidRecurringTemplateError(
      "Los días deben ser un número entero entre 1 y 365"
    )
  const today = new Date(`${todayKey(now)}T00:00:00Z`)
  const from = new Date(today)
  from.setUTCDate(from.getUTCDate() - days)
  const floor = executionDateFor(template, periodKeyFor(template, today))
  floor.setUTCDate(floor.getUTCDate() - RECURRING_MATCH_WINDOW_DAYS)
  const period = periodKeyFor(template, today)
  const { min, max } = toleranceRange(template)
  const eligible: Transaction[] = []
  const review = new Set<string>()
  const limit = 50
  for (let offset = 0; eligible.length < limit; offset += limit) {
    const rows = await deps.transactions.searchByUser(userId, {
      direction: template.direction,
      currency: template.currency,
      from: from > floor ? from : floor,
      amountMin: min.toMajor(),
      amountMax: max.toMajor(),
      query: filters.query,
      categoryId: template.categoryId,
      settledOnly: true,
      recurringCandidates: true,
      limit, offset,
    })
    for (const tx of rows) {
      if (!matchesTemplateText(tx.description, template)) {
        if (!isPossibleRecurringPayment(tx, template, period, today)) continue
        review.add(tx.id)
      }
      eligible.push(tx)
      if (eligible.length === limit) break
    }
    if (rows.length < limit) break
  }
  const [cats, accounts] = await Promise.all([
    deps.categories.listByUser(userId),
    deps.accounts.listByUser(userId),
  ])
  const items = await searchResultDTOs(deps, userId, eligible, cats, accounts)
  return { items: items.map(tx => review.has(tx.id) ? { ...tx, requiresConfirmation: true } : tx) }
}

function nextPeriodDate(template: { periodicity: string }, from: Date): Date {
  const d = new Date(from)
  if (template.periodicity === "biweekly") d.setUTCDate(d.getUTCDate() + 14)
  else if (template.periodicity === "yearly") d.setUTCFullYear(d.getUTCFullYear() + 1)
  else d.setUTCMonth(d.getUTCMonth() + 1, 1)
  return d
}

export async function getCategoryDetail(
  deps: ReadDeps,
  userId: string,
  categoryId: string,
  year: number,
  month: number
): Promise<CategoryDTO & { transactions: TransactionDTO[]; exchangeRateUnavailable: boolean }> {
  deps = await scopeBudgetPeriod(deps, userId)
  const category = await deps.categories.findById(categoryId)
  if (!category) throw new CategoryNotFoundError(categoryId)
  if (category.userId !== userId) throw new NotOwnerError()

  const limits = await deps.categories.listLimitsByUser(userId, (await getBudgetPeriod(deps, userId)).mode)
  const limit = effectiveLimit(limits, categoryId, year, month)
  const hasPlan = (await deps.categories.listByUser(userId)).some(
    (c) => c.type === "expense" && effectiveLimit(limits, c.id, year, month).isPositive
  )
  const range = await rangeOf(deps, userId, year, month)
  const [txs, accounts, plans, periods] = await Promise.all([
    deps.transactions.listByCategoryPeriod(userId, categoryId, range),
    deps.accounts.listByUser(userId),
    deps.installments?.listByUser(userId) ?? [],
    range.end >= todayKey() ? recurringPeriods(deps.recurring, userId, range, categoryId) : [],
  ])
  const filtered = filterInstallmentRecurringReservations(txs, withRecordedPending(periods, txs), plans)
  const netTxs = await netBudgetTransactions(deps, userId, filtered.txs)
  const [{ clpAmounts }, { clpTxs: netBudgetTxs, rateUnavailable }, projected] = await Promise.all([
    clpView(deps.exchangeRates, filtered.txs),
    clpView(deps.exchangeRates, netTxs),
    projectedCommitments(deps.exchangeRates, filtered.txs, filtered.plans.filter(p => p.categoryId === categoryId), filtered.periods, range),
  ])
  const manual = new Set(
    accounts.filter((a) => a.provider === "manual").map((a) => a.id)
  )
  const direction = category.type === "income" ? "credit" : "debit"
  const { used, available } = computeCategoryUsage(categoryId, limit, netBudgetTxs, range, direction)
  const remaining = historicalRemaining(netBudgetTxs, () => limit)
  const committed = computeCategoryCommitted(
    categoryId, limit.currency, netBudgetTxs, range, direction
  ).add(projected.forCategory(categoryId, limit.currency))
  return {
    id: category.id,
    name: category.name,
    type: category.type,
    icon: category.icon,
    color: category.color,
    description: category.description,
    paceEnabled: category.paceEnabled,
    limit: limit.toMajor(),
    used: used.toMajor(),
    committed: committed.toMajor(),
    available: available.toMajor(),
    free: available.subtract(committed).toMajor(),
    inPlan:
      hasPlan &&
      category.type === "expense" &&
      isInPlan({ limit: limit.toMajor(), used: used.toMajor(), committed: committed.toMajor() }),
    status: categoryStatus(used, limit),
    exchangeRateUnavailable: rateUnavailable || projected.rateUnavailable,
    transactions: filtered.txs
      .map((t, i) => ({ t, clp: clpAmounts[i] }))
      .filter(({ t }) => t.status !== "reversed" && t.status !== "duplicated")
      .map(({ t, clp }) =>
        txToDTO(
          t,
          category,
          remaining.get(t.id) ?? null,
          limit.toMajor(),
          manual.has(t.accountId),
          clp
        )
      ),
  }
}


export type InstallmentItemDTO = {
  id: string
  index: number
  dueDate: string
  amount: number
  paidAmount: number | null
  status: ItemStatus
  transaction: { id: string; description: string; amount: number; date: string } | null
}

export type InstallmentPlanDTO = {
  id: string
  kind: string
  description: string
  accountId: string
  accountName: string
  categoryId: string
  categoryName: string
  categoryIcon: string | null
  categoryColor: string | null
  totalAmount: number
  currency: string
  installmentsCount: number
  startDate: string
  dayOfMonth: number
  completedAt: string | null
  settledCount: number
  outstanding: number
  projectedOutstanding?: number
  nextDueDate: string | null
  sourceTransactionId: string | null
  projected?: boolean
  projectedRecurringId?: string | null
  projectedRecurringKey?: string | null
  items: InstallmentItemDTO[]
}

export async function listInstallmentsView(
  deps: {
    installments: InstallmentPlanRepository
    accounts: AccountRepository
    categories: CategoryRepository
    transactions: TransactionRepository
  },
  userId: string,
  today = new Date(`${todayKey()}T00:00:00.000Z`)
): Promise<InstallmentPlanDTO[]> {
  const [plans, accounts, categories] = await Promise.all([
    deps.installments.listByUser(userId),
    deps.accounts.listByUser(userId),
    deps.categories.listByUser(userId),
  ])
  if (plans.length === 0) return []

  const accById = new Map(accounts.map((a) => [a.id, a]))
  const catById = new Map(categories.map((c) => [c.id, c]))
  const txIds = plans.flatMap((p) =>
    p.items
      .map((i) => i.transactionId)
      .filter((id): id is string => id !== null)
  )
  const txById = new Map<string, Transaction>()
  for (const tx of await Promise.all(txIds.map((id) => deps.transactions.findById(id))))
    if (tx) txById.set(tx.id, tx)

  return plans.map((plan): InstallmentPlanDTO => {
    const cat = catById.get(plan.categoryId)
    const paid = plan.items
      .map((i) => (i.transactionId ? txById.get(i.transactionId)?.amount : null))
      .filter((m): m is Money => m != null)
    const pending = plan.items.find(
      (i) => !i.transactionId && !i.paidOutsideApp
    )
    return {
      id: plan.id,
      kind: plan.kind,
      description: plan.description,
      accountId: plan.accountId,
      accountName: accById.get(plan.accountId)?.name ?? "",
      categoryId: plan.categoryId,
      categoryName: cat?.name ?? "",
      categoryIcon: cat?.icon ?? null,
      categoryColor: cat?.color ?? null,
      totalAmount: plan.totalAmount.toMajor(),
      currency: plan.currency,
      installmentsCount: plan.installmentsCount,
      startDate: plan.startDate.toISOString(),
      dayOfMonth: plan.dayOfMonth,
      completedAt: plan.completedAt ? plan.completedAt.toISOString() : null,
      settledCount: progress(plan).settled,
      outstanding: plan.projected ? 0 : outstanding(plan, paid).toMajor(),
      projectedOutstanding: plan.projected ? plan.totalAmount.toMajor() : 0,
      nextDueDate: pending ? pending.dueDate.toISOString() : null,
      sourceTransactionId: plan.sourceTransactionId,
      projected: !!plan.projected,
      projectedRecurringId: plan.projectedRecurringId ?? null,
      projectedRecurringKey: plan.projectedRecurringKey ?? null,
      items: plan.items.map((i) => {
        const tx = i.transactionId ? txById.get(i.transactionId) : undefined
        return {
          id: i.id,
          index: i.index,
          dueDate: i.dueDate.toISOString(),
          amount: i.amount.toMajor(),
          paidAmount: tx ? tx.amount.toMajor() : null,
          status: itemStatus(i, today, plan),
          transaction: tx
            ? {
                id: tx.id,
                description: tx.description,
                amount: tx.amount.toMajor(),
                date: tx.date.toISOString(),
              }
            : null,
        }
      }),
    }
  })
}

