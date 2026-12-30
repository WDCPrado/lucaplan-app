import type { PeriodMode } from "../../../shared/billing-cycle.ts"

import type { CurrencyCode, Money } from "./money.ts"
import type { PeriodRange } from "../../../shared/billing-cycle.ts"


export const ACCOUNT_TYPES = [
  "checking",
  "savings",
  "credit_card",
  "credit_line",
  "wallet",
  "investment",
] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const CARD_ACCOUNT_TYPES = ["checking", "credit_card"] as const

export function accountHasCard(t: AccountType): boolean {
  return t === "checking" || t === "credit_card"
}

export function cardVariant(t: AccountType): "debito" | "credito" | null {
  if (t === "checking") return "debito"
  if (t === "credit_card") return "credito"
  return null
}

export const DIRECTIONS = ["debit", "credit"] as const
export type Direction = (typeof DIRECTIONS)[number]

export const MANUAL_PROVIDER = "manual"
export type Provider = string

export function isConnectedProvider(provider: string): boolean {
  return provider !== MANUAL_PROVIDER
}

export const CARD_TYPES = ["debito", "credito"] as const
export type CardType = (typeof CARD_TYPES)[number]

export const BUCKET_KINDS = [
  "cash",
  "overdraft",
  "credit_national",
  "credit_international",
] as const
export type BucketKind = (typeof BUCKET_KINDS)[number]

export function bucketIsCash(kind: BucketKind): boolean {
  return kind === "cash"
}

export const MOVEMENT_STATUSES = [
  "confirmed",
  "pending",
  "reversed",
  "duplicated",
] as const
export type MovementStatus = (typeof MOVEMENT_STATUSES)[number]

export const TRANSACTION_ORIGINS = [
  "email",
  "statement",
  "receipt",
  "system",
  "legacy",
] as const
export type TransactionOrigin = (typeof TRANSACTION_ORIGINS)[number]
export const BANK_ORIGINS = [
  "email",
  "statement",
] as const satisfies readonly TransactionOrigin[]

export const CREDIT_KINDS = ["income", "reimbursement", "reversal"] as const
export type CreditKind = (typeof CREDIT_KINDS)[number]

export const INTERNAL_KINDS = [
  "overdraft_draw",
  "overdraft_payment",
  "own_transfer",
  "card_payment",
  "installment_source",
  "third_party",
] as const
export type InternalKind = (typeof INTERNAL_KINDS)[number]

export function cashDelta(
  status: string,
  direction: Direction,
  amount: Money
): Money {
  if (status !== "confirmed") return amount.subtract(amount)
  return direction === "credit" ? amount : amount.negate()
}

export const CATEGORY_STATUSES = [
  "bueno",
  "moderado",
  "completado",
  "excedido",
] as const
export type CategoryStatus = (typeof CATEGORY_STATUSES)[number]

export const CATEGORY_TYPES = ["income", "expense"] as const
export type CategoryType = (typeof CATEGORY_TYPES)[number]

export function categoryTypeForDirection(direction: Direction): CategoryType {
  return direction === "credit" ? "income" : "expense"
}


export type Bank = {
  id: string
  userId: string
  name: string
  isActive: boolean
  provider: Provider
  connectionMethod?: "email" | null
  lastSyncedAt: Date | null
}

export type Account = {
  id: string
  userId: string
  bankId: string
  name: string
  accountType: AccountType
  currency: CurrencyCode
  balance: Money
  color: string | null
  cardLast4: string | null
  provider: Provider
  externalId: string | null
  reconciledUntil?: Date | null
  hidden?: boolean
}

export function visibleAccounts(accounts: Account[]): Account[] {
  return accounts.filter((account) => !account.hidden)
}

export type Card = {
  id: string
  userId: string
  accountId: string
  cardType: CardType
  cardLast4: string
  brand: string | null
  provider: Provider
  externalId: string | null
}

export type BalanceBucket = {
  id: string
  userId: string
  accountId: string
  cardId: string | null
  kind: BucketKind
  currency: CurrencyCode
  limitAmount: Money
  used: Money
  available: Money
  asOf: Date | null
}

export function overdraftUsed(limitAmount: Money, available: Money): Money {
  return limitAmount.subtract(available)
}

export type Category = {
  id: string
  userId: string
  name: string
  type: CategoryType
  icon: string | null
  color: string | null
  description: string | null
  paceEnabled: boolean
}

export type CategoryLimit = {
  id: string
  categoryId: string
  year: number
  month: number
  limit: Money
  periodOnly?: boolean
}

export type MonthlyBudget = {
  id: string
  userId: string
  year: number
  month: number
  globalLimit: Money
  followsIncome?: boolean
}

export type Transaction = {
  id: string
  userId: string
  accountId: string
  categoryId: string | null
  date: Date
  description: string
  amount: Money
  direction: Direction
  status: MovementStatus
  isInternal: boolean
  externalId: string | null
  recurringTemplateId?: string | null
  periodKey?: string | null
  installmentItemId?: string | null
  origin?: TransactionOrigin
  creditKind?: CreditKind | null
  internalKind?: InternalKind | null
  reversalOfId?: string | null
  incomeSourceId?: string | null
}


export type UpdateTransaction = {
  id: string
  description: string
  date: Date
  amount: Money
  direction: Direction
  categoryId: string | null
  clearReconciliation?: boolean
}

export type NewBank = { userId: string; name: string }

export type NewAccount = {
  userId: string
  bankId: string
  name: string
  accountType: AccountType
  currency: CurrencyCode
  balance: Money
  color: string | null
  cardLast4: string | null
}


export type CategoryInput = {
  id?: string
  userId: string
  name: string
  type: CategoryType
  icon: string | null
  color: string | null
  description: string | null
  paceEnabled?: boolean
}

export type LimitInput = {
  mode: PeriodMode
  categoryId: string
  year: number
  month: number
  limit: Money
}

export type MonthlyBudgetInput = {
  mode: PeriodMode
  userId: string
  year: number
  month: number
  globalLimit: Money
  followsIncome?: boolean
}

export type TransactionSearchFilters = {
  query?: string
  direction?: Direction
  categoryId?: string
  bankName?: string
  from?: Date
  to?: Date
  amountMin?: number
  amountMax?: number
  limit?: number
  offset?: number
  uncategorized?: boolean
  settledOnly?: boolean
  currency?: string
  recurringCandidates?: boolean
}


export interface BankRepository {
  listByUser(userId: string): Promise<Bank[]>
  create(input: NewBank): Promise<Bank>
  findById(id: string): Promise<Bank | null>
  delete(bankId: string): Promise<void>
}

export interface AccountRepository {
  listByUser(userId: string): Promise<Account[]>
  findById(id: string): Promise<Account | null>
  create(input: NewAccount): Promise<Account>
  listByBank(bankId: string): Promise<Account[]>
  setBalance(accountId: string, balance: Money): Promise<void>
}

export interface BalanceBucketRepository {
  listByUser(userId: string): Promise<BalanceBucket[]>
  listByAccount(accountId: string): Promise<BalanceBucket[]>
  updateAmounts(
    bucketId: string,
    amounts: {
      limitAmount: Money
      used: Money
      available: Money
      asOf: Date | null
    }
  ): Promise<void>
}

export interface CategoryRepository {
  listByUser(userId: string): Promise<Category[]>
  findById(id: string): Promise<Category | null>
  upsert(input: CategoryInput): Promise<Category>
  createMany(inputs: CategoryInput[]): Promise<void>
  delete(categoryId: string): Promise<void>
  listLimitsByUser(userId: string, mode: PeriodMode): Promise<CategoryLimit[]>
  setLimit(input: LimitInput): Promise<CategoryLimit>
}

export interface MonthlyBudgetRepository {
  listByUser(userId: string, mode: PeriodMode): Promise<MonthlyBudget[]>
  set(input: MonthlyBudgetInput): Promise<MonthlyBudget>
  setFollowingIncome(
    input: Omit<MonthlyBudgetInput, "followsIncome">
  ): Promise<boolean>
}

export interface TransactionRepository {
  listByUserPeriod(userId: string, range: PeriodRange): Promise<Transaction[]>
  listByCategoryPeriod(
    userId: string,
    categoryId: string,
    range: PeriodRange
  ): Promise<Transaction[]>
  searchByUser(
    userId: string,
    filters: TransactionSearchFilters
  ): Promise<Transaction[]>
  countByUser(
    userId: string,
    filters: TransactionSearchFilters
  ): Promise<number>
  amountBounds?(userId: string): Promise<{ min: number; max: number }>
  findById(id: string): Promise<Transaction | null>
  update(input: UpdateTransaction): Promise<Transaction>
  setCategory(
    transactionId: string,
    categoryId: string | null
  ): Promise<Transaction>
  setCategoryIfUncategorized(
    transactionId: string,
    categoryId: string
  ): Promise<boolean>
  setCreditKind(transactionId: string, creditKind: CreditKind, userId: string): Promise<Transaction>
  delete(transactionId: string): Promise<void>
}


export class AccountNotFoundError extends Error {
  constructor(id: string) {
    super(`Cuenta no encontrada: ${id}`)
    this.name = "AccountNotFoundError"
  }
}

export class CategoryNotFoundError extends Error {
  constructor(id: string) {
    super(`Categoría no encontrada: ${id}`)
    this.name = "CategoryNotFoundError"
  }
}

export class CategoryInUseError extends Error {
  constructor(recurring: number, plans: number) {
    const users = [
      recurring > 0 ? `${recurring} recurrente(s)` : null,
      plans > 0 ? `${plans} plan(es) de cuotas` : null,
    ]
      .filter(Boolean)
      .join(" y ")
    super(
      `No se puede eliminar: la usan ${users}. Cámbialos de categoría primero.`
    )
    this.name = "CategoryInUseError"
  }
}

export class InvalidMonthlyBudgetError extends Error {
  constructor(message = "Presupuesto del mes inválido") {
    super(message)
    this.name = "InvalidMonthlyBudgetError"
  }
}

export class InvalidCreditKindChangeError extends Error {
  constructor(message = "Solo un abono de ingreso o reembolso puede cambiar de tipo") {
    super(message)
    this.name = "InvalidCreditKindChangeError"
  }
}

export class TransactionCurrencyMismatchError extends Error {
  constructor() {
    super("La moneda del movimiento no coincide con la de la cuenta")
    this.name = "TransactionCurrencyMismatchError"
  }
}

export class CardLast4RequiredError extends Error {
  constructor() {
    super(
      "La cuenta requiere los últimos 4 dígitos de la tarjeta (4 dígitos numéricos)"
    )
    this.name = "CardLast4RequiredError"
  }
}

export class NotOwnerError extends Error {
  constructor() {
    super("El recurso no pertenece al usuario")
    this.name = "NotOwnerError"
  }
}

export class ConnectedAccountReadOnlyError extends Error {
  constructor() {
    super(
      "Las cuentas y movimientos conectados por el banco son de solo lectura"
    )
    this.name = "ConnectedAccountReadOnlyError"
  }
}

export class BankConnectionError extends Error {
  constructor(message = "No se pudo conectar con el proveedor bancario") {
    super(message)
    this.name = "BankConnectionError"
  }
}

export class WebhookSignatureError extends Error {
  constructor() {
    super("Firma de webhook inválida")
    this.name = "WebhookSignatureError"
  }
}
