import { isDuplicateInstallmentPayment } from "./duplicate-installment-payment.ts"
// Use-cases de lectura financiera. DTOs con montos en unidad mayor (number). Ownership por userId.
// Categorías GLOBALES del usuario; el límite es por mes con carry-forward (ver effectiveLimit).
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

import { currencyPositions } from "./financial-position.ts"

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
  // Opcional: los ingresos programados (WDC-185) entran al ingreso del plan. Sin él, solo abonos.
  incomeSources?: IncomeSourceRepository
  reimbursements?: Pick<ReimbursementReadRepository, "listForTransactions">
  // Permite marcar movimientos y anticipar gastos recurrentes aún sin movimiento.
  recurring?: RecurringTemplateRepository
  // Opcional: el presupuesto suma las cuotas del mes al comprometido de su categoría.
  installments?: InstallmentPlanRepository
  // Opcional: modo del período (calendario o ciclo de la tarjeta). Sin él, mes calendario.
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
  provider: string // "manual" | "bancochile"; las conectadas son de solo lectura (badge)
  connectionMethod?: string | null // "email" (solo conectadas) = saldos ESTIMADOS
  lastSyncedAt: string | null // ISO; última sync del banco conectado (null en cuentas manuales)
  reconciledUntil?: string | null // ISO; corte de la última cartola conciliada; null = nunca
  buckets?: BucketDTO[] // saldos/cupos por bucket (solo cuentas conectadas). Montos en unidad mayor.
}

// Saldo/cupo para la UI: cash | overdraft | credit_national | credit_international.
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
  duplicateInstallmentPayment?: boolean // cobro sobrante desvinculado; puede eliminarse
  editable: boolean // true solo si su cuenta es manual (las conectadas son de solo lectura)
  description: string
  amount: number
  direction: string
  date: string
  status: string // confirmed | pending | reversed | duplicated (solo confirmed cuenta)
  isInternal?: boolean // ajuste de saldo; no participa en ingresos, gastos ni presupuesto
  creditKind?: string | null // abono no interno: income | reimbursement | reversal
  incomeSourceId?: string | null // abono income vinculado a un ingreso programado (WDC-185)
  categoryId: string | null
  categoryName: string | null
  categoryIcon: string | null
  categoryColor: string | null
  remaining: number | null // histórico: lo que quedaba de la categoría justo tras este movimiento
  categoryLimit: number | null // límite efectivo del mes de su categoría (para el arco); null si no aplica
  amountClp?: number | null // equivalente CLP ESTIMADO si la moneda no es CLP (dólar del día); null si ya es CLP
  recurringTemplateId?: string | null // plantilla que lo generó; la UI marca el movimiento y ofrece pausar/eliminar
  recurringIsActive?: boolean | null // ¿esa plantilla está activa o pausada? null si no es recurrente
  recurringEndDate?: string | null // ISO del término de esa plantilla; null = indefinido
  installmentItemId?: string | null // cuota de un plan que este movimiento salda; null si no lo es
  installmentSourceCount?: number | null // esta compra se transformó en un plan de N cuotas; null si no
  // Fila DERIVADA (no es una transacción real): la cuota que vence este mes y aún no se paga, para
  // mostrarla como "Por cobrar" igual que una recurrente. Abre el modal como cualquier movimiento.
  installmentForecast?: boolean
  // Solo en filas forecast: el plan dueño de la cuota, para recategorizarlo desde el modal (una
  // fila derivada no tiene transacción propia que recategorizar).
  installmentPlanId?: string | null
}

export type CategoryDTO = {
  id: string
  name: string
  type: string // "income" (ingreso) | "expense" (gasto)
  icon: string | null
  color: string | null
  description: string | null // contexto para la IA; se edita en el modal
  paceEnabled: boolean // ¿muestra el ritmo del período? Se apaga por categoría en su modal
  limit: number
  used: number
  committed: number // comprometido: Σ pending del mes (recurrentes aún no cobradas); capa aparte del usado
  available: number // limit − used (para «sobre el tope»)
  free: number // limit − used − committed: lo que «quedan» de verdad
  // ¿Está en el plan del período? Gasto con tope, o sin tope pero con gasto o comprometido en el
  // período (entra con tope 0: todo es exceso). Se calcula al leer; sin movimientos vuelve a «sin tope».
  inPlan: boolean
  status: string
  // Ritmo del período en curso (hoy / esta semana): gastado vs presupuesto, con su semáforo.
  // Solo en categorías de gasto con tope, mirando el mes actual; null/ausente en el resto.
  pace?: PaceDTO | null
}

export type PaceDTO = {
  frequency: PaceFrequency
  nextResetDate: string // día civil siguiente al cierre del ritmo, incluidos períodos recortados
  spent: number // gastado en el período (hoy o desde el lunes)
  budget: number // presupuesto del período; estable durante el período
  status: "ok" | "alerta" | "excedido" // silencio <80%, alerta 80–100%, excedido >100%
}

export type BudgetViewDTO = {
  categories: CategoryDTO[]
  incomeProgress?: { expected: number; received: number; pending: number }
  income: number // fuentes activas efectivas + abonos CLP no cubiertos por esas fuentes
  spent: number // todo gasto CLP confirmado no interno del período, con o sin categoría o tope
  reimbursementAdjustment?: number // compensación ya incluida en los ingresos del medidor
  committed: number // pendientes, recurrentes aún sin movimiento y cuotas por cobrar, con o sin tope
  // Hay movimientos en USD sin dólar observado: quedaron fuera de los totales (no se inventa tasa).
  exchangeRateUnavailable: boolean
  globalLimit: number | null // límite global efectivo del mes (carry); null = no definido
  // El tope efectivo lo puso «Igualar al ingreso» y sigue solo al total del plan (heredado con él).
  globalLimitFollowsIncome: boolean
  allocated: number // Σ límites efectivos de las categorías de GASTO
  remainingToAllocate: number | null // globalLimit − allocated; null sin límite global
  // Los dos excedentes del mes, que NO son lo mismo y pueden convivir (la UI no los suma):
  // descuadre entre categorías vs. plata que de verdad no había. 0 = nadie se pasó.
  capsOverspend: number // Σ max(0, usado − tope) de las categorías de gasto con tope
  monthOverspend: number // max(0, gasto del mes − límite global); 0 sin límite global
  // Titular del Inicio (WDC-177): mín(margen real, lo planificado que queda). Puede ser negativo.
  spendable: SpendableDTO
  // Ritmo global (WDC-177): reparte lo disponible al inicio del período y solo cuenta el gasto
  // que no salda un compromiso (recurrente o cuota). Reemplaza a `globalLimit` en la curva.
  globalPace: GlobalPaceDTO
}

export type SpendableDTO = {
  amount: number // mín(margin, plannedLeft)
  margin: number // ingresos − gastado − comprometido (− compensación de reembolsos): el balance de hoy
  plannedLeft: number // topes menos todo el gasto y los compromisos, incluso sin categoría
  limitedBy: "margin" | "plan" // cuál de las dos manda; empate = "plan"
}

export type GlobalPaceDTO = {
  // Base de la curva, estable en el período: spendable.amount + gasto de ritmo ya hecho en el período.
  budget: number
  // Gasto de ritmo por fecha del período (mismo orden que los días del rango), en CLP: cargos
  // confirmados no internos SIN recurringTemplateId ni installmentItemId.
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

// Lleva a CLP los montos en otra moneda usando el dólar observado de la FECHA de cada movimiento
// (el histórico no cambia → el CLP estimado es estable entre vistas). Devuelve las tx con amount en
// CLP para las FÓRMULAS y, alineado a `txs`, el CLP estimado por tx para el DTO (null si ya venía en
// CLP o si no hay tasa). Sin dólar observado el movimiento queda FUERA de `clpTxs` (no se inventa una
// tasa) y `rateUnavailable` lo avisa. Los rates se cachean por año en el adapter.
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
    // Solo los gastos convertidos entran al plan CLP. En los abonos USD el equivalente
    // es informativo (clpAmounts): el ingreso y lo recibido se miden por moneda.
    clpTxs: converted.filter(
      (t, i): t is T => t !== null && (t.direction === "debit" || txs[i].amount.currency === CLP)
    ),
    clpAmounts: txs.map((t, i) =>
      t.amount.currency === "CLP" ? null : converted[i]?.amount.toMajor() ?? null
    ),
    rateUnavailable: converted.some((t, i) => t === null && txs[i].direction === "debit"),
  }
}

// "Quedan" histórico: recorre los gastos (débito) de más antiguo a más nuevo acumulando por
// categoría; a cada movimiento le asigna limit − acumulado hasta ese punto. `txs` viene más-nuevo
// primero (orden del repo), así que se recorre en reversa.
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

// Categorías del usuario con su límite EFECTIVO para (year, month) — carry-forward incluido.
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

function liquidityInPesos(accounts: Account[], buckets: BalanceBucket[]) {
  const position = currencyPositions(accounts, buckets).find(p => p.currency === CLP)!
  return {
    activeCash: position.cash,
    netPosition: position.cash - position.overdraftUsed,
    overdraftDebt: position.overdraftUsed,
  }
}

/** Últimos saldos registrados, independientes del período que se está mirando. */
export async function getCurrentLiquidity(
  deps: Pick<ReadDeps, "accounts" | "balanceBuckets">,
  userId: string
) {
  const [all, buckets] = await Promise.all([
    deps.accounts.listByUser(userId),
    deps.balanceBuckets?.listByUser(userId) ?? [],
  ])
  const accounts = visibleAccounts(all)
  const byAccount = Map.groupBy(buckets, b => b.accountId)
  return {
    ...liquidityInPesos(accounts, buckets),
    rows: accounts.flatMap(account => {
      const { activeCash, overdraftDebt } = liquidityInPesos([account], byAccount.get(account.id) ?? [])
      if (!activeCash && !overdraftDebt) return []
      return [{ id: account.id, name: account.name, activeCash, overdraftDebt }]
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
  // Montos en otra moneda (USD) convertidos a CLP por el dólar de su fecha, para que cuenten.
  const netTxs = await netBudgetTransactions(deps, userId, txs)
  const { clpTxs } = await clpView(deps.exchangeRates, netTxs)

  // Gastos: todo gasto real, con o sin categoría o tope (mismo criterio que `spent` del plan).
  const expense = clpTxs
    .filter(
      (t) =>
        t.direction === "debit" &&
        t.amount.currency === CLP &&
        t.status === "confirmed" &&
        !t.isInternal
    )
    .reduce((s, t) => s.add(t.amount), Money.zero(CLP))

  const buckets = await deps.balanceBuckets?.listByUser(userId) ?? []
  return {
    ...liquidityInPesos(accounts, buckets),
    creditCardDebts: accounts.filter(a => a.accountType === "credit_card").map(a => ({
      accountId: a.id,
      name: a.name,
      debt: currencyPositions([a], buckets).find(p => p.currency === CLP)!.cardDebt,
    })).filter(d => d.debt > 0),
    // Ingreso del plan CLP del período: programados + abonos sueltos (el USD va aparte, nunca convertido).
    income: incomeOfPeriod(netTxs, range, CLP, sources, today).toMajor(),
    expense: expense.toMajor(),
    // Solo categorías de gasto: mismo criterio que `allocated` en la vista de presupuestos.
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
  },
  userId: string
): Promise<AccountDTO[]> {
  const [accounts, banks, allBuckets] = await Promise.all([
    deps.accounts.listByUser(userId),
    deps.banks.listByUser(userId),
    deps.balanceBuckets.listByUser(userId),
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
    }
  })
}

// Metadata de enlaces, en una consulta por página. Nunca modifica montos bancarios.
async function withReimbursementCounts(deps: ReadDeps, userId: string, rows: TransactionDTO[]): Promise<TransactionDTO[]> {
  const ids = rows.filter(t => !t.installmentForecast).map(t => t.id)
  if (!ids.length) return rows
  const links = await deps.reimbursements?.listForTransactions(userId, ids) ?? []
  const counts = new Map<string, number>()
  for (const link of links) {
    counts.set(link.expenseId, (counts.get(link.expenseId) ?? 0) + 1)
    counts.set(link.creditId, (counts.get(link.creditId) ?? 0) + 1)
  }
  return rows.map(tx => ({ ...tx, reimbursementCount: counts.get(tx.id) ?? 0 }))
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
  // "Quedan" histórico en CLP (USD ya convertidos), indexado por id.
  const remaining = historicalRemaining(
    clpTxs,
    (id) => limitById.get(id) ?? null
  )
  // La lista no muestra reversados ni duplicados (ruido); sí muestra confirmed y pending.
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
  // Cuotas por cobrar del mes: filas DERIVADAS, no transacciones. Se anticipan como "Por cobrar"
  // igual que una recurrente y desaparecen solas al pagarse (ahí nace la transacción real). No se
  // persiste nada: por eso el disparo por correo sigue intacto y no hay doble conteo.
  const forecast = installmentForecastRows(filtered.plans, range, catById)
  // Orden por fecha desc para TODO el conjunto: la lista agrupa por día filas CONTIGUAS, así que
  // un forecast fuera de orden partiría un día en dos grupos (keys duplicadas en React) y además
  // mostraría la cuota lejos de su fecha. El sort es estable: dentro del día, forecast primero.
  return withReimbursementCounts(deps, userId, [...forecast, ...withState].sort((a, b) =>
    b.date.localeCompare(a.date)
  ))
}

// Construye las filas de pronóstico de las cuotas que vencen en el rango del mes y aún no se pagan.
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

// Marca en cada DTO si su plantilla recurrente está activa o pausada. Se resuelve en el servidor
// (una consulta por vista) para que el modal no tenga que ir a buscarlo al montarse.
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
  // Una compra transformada en cuotas queda neutralizada: sin este sello se vería como un gasto
  // interno cualquiera, sin explicar por qué no cuenta. La cuota en sí ya se marca por su ítem.
  const hasInstallments = deps.installments && dtos.length > 0
  if (!hasRecurring && !hasInstallments) return dtos

  const [templates, plans] = await Promise.all([
    hasRecurring ? deps.recurring!.listByUser(userId) : Promise.resolve([]),
    hasInstallments
      ? deps.installments!.listByUser(userId)
      : Promise.resolve([]),
  ])
  const byId = new Map(templates.map((t) => [t.id, t]))
  // Compra origen → cuántas cuotas, para el sello "Compra en N cuotas" en el movimiento.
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

// Tope del triage: se piden TRIAGE_LIMIT+1 filas para señalar "hay más" sin count.
const TRIAGE_LIMIT = 50

export type UncategorizedDTO = {
  transactions: TransactionDTO[]
  hasMore: boolean
}

// Movimientos sin categoría elegibles del usuario, ACOTADOS al mes (year, month) —más nuevos
// primero— para el triage del dashboard. Solo el mes en vista: los pendientes de meses anteriores no
// abruman el triage inicial. El criterio de elegibilidad vive en el filtro `uncategorized` del repo.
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
      to: new Date(`${range.end}T00:00:00Z`), // último día del mes, inclusive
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

/** Detalle de un movimiento para navegación directa desde un reembolso relacionado. */
export async function getLinkedTransactionDTO(deps: ReadDeps, userId: string, transactionId: string): Promise<TransactionDTO | null> {
  const tx = await deps.transactions.findById(transactionId)
  if (!tx || tx.userId !== userId || tx.status !== "confirmed") return null
  const [cats, accounts] = await Promise.all([deps.categories.listByUser(userId), deps.accounts.listByUser(userId)])
  return (await searchResultDTOs(deps, userId, [tx], cats, accounts))[0] ?? null
}

// Búsqueda de movimientos con filtros combinados. Devuelve TransactionDTO[] (sin "quedan" histórico,
// que es propio de la vista por periodo). editable según el origen de la cuenta.
export async function searchTransactions(
  deps: ReadDeps,
  userId: string,
  filters: TransactionSearchFilters
): Promise<TransactionDTO[]> {
  // El buscador mira la cartola: solo lo que ya ocurrió. Se fuerza acá (no en el endpoint) para
  // que ninguna llamada pueda pedir las recurrentes por cobrar por accidente.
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

// Búsqueda paginada (pantalla Movimientos): mismos filtros, orden y DTO que `searchTransactions`;
// `total` cuenta con el mismo where. `page` desde 1; inválido → 1. `pageSize` 1..100; inválido → 20.
// Una página pasada del final devuelve items vacíos con el total real.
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

// Mapeo común del buscador: categoría, editable según el origen de la cuenta, monto en CLP y
// estado de recurrencia.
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

// Rango de montos (magnitudes) del usuario para acotar el slider del buscador. {0,0} si aún no
// hay movimientos (o el repo no soporta el aggregate).
export async function getAmountBounds(
  deps: { transactions: TransactionRepository },
  userId: string
): Promise<AmountBoundsDTO> {
  const b = await deps.transactions.amountBounds?.(userId)
  return b ?? { min: 0, max: 0 }
}

/** Planificar y su presupuesto usan la misma lectura de movimientos, reembolsos y vencimientos. */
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

/** La ocurrencia financiada queda representada por las cuotas, aun si el cron creó un pendiente.
 * Los cargos confirmados jamás se ocultan; la compra se neutraliza solo al vincularla. */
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
    // Hasta vincular un cargo real de esa misma ocurrencia, el gasto confirmado manda en
    // este ciclo: no agregar también la cuota proyectada. En ciclos futuros sigue la reserva.
    plans: plans.filter(plan => !plan.projected || !txs.some(t =>
      t.status === "confirmed" && !t.isInternal && t.direction === "debit" &&
      t.accountId === plan.accountId && t.amount.currency === plan.currency &&
      replacesRecurringOccurrence(plan, t.recurringTemplateId, t.periodKey)
    )),
  }
}

type PeriodFlows = Awaited<ReturnType<typeof readPeriodFlows>>

// El pendiente puede materializarse entre las dos lecturas. Solo se descuenta de la
// proyección si ya está entre los movimientos. Un pago cuenta incluso fuera del rango.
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
  // Ritmo del período (dashboard): frecuencia configurada + "hoy" ("YYYY-MM-DD") del calendario
  // del usuario. Sin esto (u otras vistas/meses pasados) las categorías no llevan `pace`.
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
  // Ingreso del plan CLP del período (programados + abonos sueltos), calculado al leer (el USD nunca
  // se suma al CLP). La meta de cada categoría de ingreso es lo que el plan le cuenta: el aporte de
  // sus programados más sus abonos sueltos.
  const plan = planIncome(netBudgetTxs, range, CLP, sources, today)
  const income = plan.total
  const incomeGoal = new Map<string, Money>()
  const addGoal = (categoryId: string | null, amount: Money) => {
    if (categoryId) incomeGoal.set(categoryId, (incomeGoal.get(categoryId) ?? Money.zero(CLP)).add(amount))
  }
  for (const s of plan.sources) addGoal(s.source.categoryId, s.contribution)
  for (const tx of plan.loose) addGoal(tx.categoryId, tx.amount)
  // Cifras por categoría en Money, ANTES de bajarlas al DTO: los excedentes del mes se suman
  // desde acá en vez de recalcular el uso o reconstruir montos desde los números del DTO.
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
    // Ritmo del período: solo gasto con tope y solo si la vista mira el mes de "hoy". El DTO
    // se recalcula en cada lectura (router.refresh tras registrar un gasto lo actualiza solo).
    const paceDTO =
      pace?.frequency &&
      category.type === "expense" &&
      // Apagado en esta categoría: se gasta de una vez (una suscripción se cobra un día del mes),
      // así que repartir su tope por día o por semana solo produce un semáforo que miente.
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
              nextResetDate: nextReset.toISOString().slice(0, 10),
              spent: p.spent.toMajor(),
              budget: p.budget.toMajor(),
              status: paceStatus(p.spent, p.budget),
            }
          })()
        : null
    return { category, limit, used, available, committed, paceDTO }
  })
  // Sin ningún tope de gasto no hay plan: ninguna categoría entra (mismo criterio que
  // `computeSpendable` y `computeCapsOverspend`).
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
      // Ingreso: llegar a la meta es bueno, no "excedido" — el semáforo es solo de gastos.
      status:
        category.type === "income" ? "bueno" : categoryStatus(used, limit),
      pace: paceDTO,
    })
  )
  // Orden, en dos niveles:
  //  1) las que muestran RITMO del período arriba — son las accionables hoy; las que no lo tienen
  //     (apagado, sin tope, o un mes que no es el actual) caen debajo sin mezclarse;
  //  2) dentro de cada grupo, WDC-13: la de la transacción más reciente del mes primero. `txs`
  //     viene más-nuevo primero, así que el primer encuentro de cada categoría marca su recencia;
  //     las sin movimiento este mes quedan al final de su grupo (sort estable).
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
  // Gastado y comprometido del plan: todo gasto real del período, con o sin categoría o tope
  // (WDC-171). Los topes solo miden categorías y ritmo; no deciden qué plata salió.
  const isPlanDebit = (t: Transaction) =>
    t.direction === "debit" && !t.isInternal && t.amount.currency === CLP && inRange(t.date, range)
  const spent = netBudgetTxs
    .filter((t) => isPlanDebit(t) && t.status === "confirmed")
    .reduce((s, t) => s.add(t.amount), Money.zero(CLP))
  const committed = netBudgetTxs
    .filter((t) => isPlanDebit(t) && t.status === "pending")
    .reduce((s, t) => s.add(t.amount), projected.total)
  // Los abonos vinculados ya se netean en la proyección, también entre ciclos.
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

/**
 * Déficit del período anterior: gastos realizados contra sus ingresos, sin topes ni pendientes.
 * `getBudgetView` resuelve el mes o ciclo y la compensación de reembolsos para no contarlos dos veces.
 */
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
  date: string // YYYY-MM-DD
  description: string
  amount: number
  currency: CurrencyCode
  accountName: string
  incomeSourceId: string | null // programado al que corresponde; null = suelto
}

// Los abonos que forman el ingreso del plan del período (mes o ciclo), más reciente primero. Misma
// regla que `incomeOfPeriod`; CLP y USD vienen por separado (cada uno con su moneda).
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
  label: string // nombre visible; la clave de match (description) no se expone al cliente
  accountId: string
  accountName: string
  categoryId: string
  categoryName: string
  categoryIcon: string | null
  categoryColor: string | null
  direction: string
  baseAmount: number
  minAmount: number // extremos del rango de match, ya calculados para mostrarlos
  maxAmount: number
  currency: string
  tolerancePct: number
  periodicity: string
  dayOfMonth: number | null
  startDate: string // ISO: el cliente no recibe Date de un server component
  endDate: string | null // ISO; null = indefinida
  hasEnded: boolean // su fecha de fin ya pasó: no ejecuta más ni puede reactivarse
  isActive: boolean
  nextExecution: string // ISO del próximo cobro esperado: lo que el usuario viene a mirar
  possiblePayment?: boolean // cargo reciente que solo puede vincularse con confirmación
  currentExecution: string | null
  currentPeriodPaid: boolean // el cobro del período en curso ya llegó (transacción confirmed)
  // Ese cobro lo marcó el usuario a mano, no el banco: es lo único que puede deshacerse.
  currentPeriodPaidManually: boolean
  url: string | null // portal de pago opcional (solo http/https)
}

// Plantillas recurrentes del usuario con nombres resueltos y el rango de tolerancia ya derivado,
// para la vista /recurring.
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
  // «Hoy» es el día civil de Chile a medianoche UTC, como las fechas de período de las plantillas:
  // a las 22:00 en Chile ya es mañana en UTC y el período en curso no puede adelantarse.
  const today = new Date(`${todayKey(now)}T00:00:00.000Z`)
  const from = new Date(today)
  from.setUTCDate(from.getUTCDate() - RECURRING_MATCH_WINDOW_DAYS)
  // Una lectura para todas las plantillas, con la misma ventana inicial del selector.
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
    // Pagado = el período en curso ya tiene su cargo real (confirmed); el comprometido pending no,
    // ni un cargo de otro período guardado en este (`periodTransactionPaying`).
    const periodTx = periodTransactionPaying(
      t,
      periodKey,
      await deps.recurring.findPeriodTransaction(t.id, periodKey)
    )
    const paid = periodTx?.status === "confirmed"
    // Próximo cobro: la ejecución del período en curso si aún no pasó, o si venció hace poco
    // (ventana de `periodsAround`, dentro de vigencia) y sigue sin pagarse; si no, la del siguiente.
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

// Una glosa distinta nunca se acepta por el camino del vínculo ordinario.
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
  // Fechas de movimiento = día civil a medianoche UTC; "hoy" es el día civil de Chile.
  const today = new Date(`${todayKey(now)}T00:00:00Z`)
  const from = new Date(today)
  from.setUTCDate(from.getUTCDate() - days)
  const floor = executionDateFor(template, periodKeyFor(template, today))
  floor.setUTCDate(floor.getUTCDate() - RECURRING_MATCH_WINDOW_DAYS)
  const period = periodKeyFor(template, today)
  const { min, max } = toleranceRange(template)
  const eligible: Transaction[] = []
  const review = new Set<string>()
  // El filtro de texto y cuenta depende de la plantilla. Una página de cargos ajenos
  // no debe esconder un pago que sí apareció en la lista de recurrentes.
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

// Un día dentro del período siguiente al que contiene a `from` (basta para derivar su clave).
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
): Promise<CategoryDTO & { transactions: TransactionDTO[] }> {
  deps = await scopeBudgetPeriod(deps, userId)
  const category = await deps.categories.findById(categoryId)
  if (!category) throw new CategoryNotFoundError(categoryId)
  if (category.userId !== userId) throw new NotOwnerError()

  const limits = await deps.categories.listLimitsByUser(userId, (await getBudgetPeriod(deps, userId)).mode)
  const limit = effectiveLimit(limits, categoryId, year, month)
  // Igual que en `getBudgetView`: sin ningún tope de gasto no hay plan.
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
  const [{ clpAmounts }, { clpTxs: netBudgetTxs }, projected] = await Promise.all([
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

// --- Planes de cuotas ---

export type InstallmentItemDTO = {
  id: string
  index: number
  dueDate: string // ISO
  amount: number // card: definitivo; loan: estimación (el correo manda)
  paidAmount: number | null // lo efectivamente registrado; null si aún no se registró
  status: ItemStatus
  // Movimiento que pagó la cuota; null si está pendiente o se pagó fuera de la app.
  transaction: { id: string; description: string; amount: number; date: string } | null
}

export type InstallmentPlanDTO = {
  id: string
  kind: string // card | loan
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
  startDate: string // ISO
  dayOfMonth: number
  completedAt: string | null
  settledCount: number // avance: cuotas saldadas por cualquier vía
  outstanding: number // deuda registrada; cero para una proyección
  projectedOutstanding?: number // compromiso futuro, aún no es deuda
  nextDueDate: string | null // ISO del próximo vencimiento pendiente
  sourceTransactionId: string | null
  projected?: boolean
  projectedRecurringId?: string | null
  projectedRecurringKey?: string | null
  items: InstallmentItemDTO[]
}

/**
 * Planes del usuario con nombres resueltos, estado por cuota y saldo real.
 *
 * El saldo se calcula sobre los montos EFECTIVAMENTE registrados, no sobre el cronograma: en un
 * plan `loan` las cuotas varían (intereses, seguros, la última difiere), así que el cronograma es
 * una estimación y mostrar su resta como deuda mentiría.
 */
export async function listInstallmentsView(
  deps: {
    installments: InstallmentPlanRepository
    accounts: AccountRepository
    categories: CategoryRepository
    transactions: TransactionRepository
  },
  userId: string,
  // «Hoy» es el día civil de Chile, como en las recurrentes: a las 21:00 ya es mañana en UTC y una
  // cuota que vence hoy saldría «vencida».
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
  // Movimientos de las cuotas ya registradas: su monto real da el saldo y la cuota los muestra.
  // ponytail: una lectura por cuota pagada; si los planes crecen, un `findByIds` en el port.
  const txIds = plans.flatMap((p) =>
    p.items
      .map((i) => i.transactionId)
      .filter((id): id is string => id !== null)
  )
  const txById = new Map<string, Transaction>()
  for (const id of txIds) {
    const tx = await deps.transactions.findById(id)
    if (tx) txById.set(id, tx)
  }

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

