
import { equivalentBankText } from "./bank-text.ts"
import type { CreditKind, InternalKind } from "./finance.domain.ts"
import type { BudgetedReimbursement } from "./reimbursement.domain.ts"
import { THIRD_PARTY_KIND } from "./third-party-fund.domain.ts"
import { isFromBank, type RecurringTemplate } from "./recurring.domain.ts"

export type ReconciliationMovement = {
  id: string
  date: string
  description: string
  amount: number
  currency: string
  direction: string
  categoryId: string | null
  bucketId: string | null
  status: string
  isInternal: boolean
  bankReceivedAt: string | null
  recurringOnly?: boolean
  installmentItemId?: string | null
  installmentOnly?: boolean
  cardInstallment?: boolean
  linked: boolean
  reimbursementAmount: number
  updatedAt: string
  origin?: string
  inferredOwnCredit?: boolean
  creditKind?: CreditKind | null
  internalKind?: InternalKind | null
  incomeSourceId?: string | null
  budgetedReimbursements?: BudgetedReimbursement[]
}
export type ReconciliationState = {
  accountType: string
  reconciledUntil?: string | null
  learnedIncomeCategories?: { normalizedText: string; categoryId: string }[]
  topIncomeCategoryId?: string | null
  incomeSources?: ReconciliationIncomeSource[]
  recurringTemplates?: ReconciliationRecurringTemplate[]
  buckets: {
    id: string
    kind: string
    currency: string
    reconciledAt: string | null
  }[]
  movements: ReconciliationMovement[]
  categories: { id: string; type: string; isActive?: boolean }[]
  loanPlans?: ReconciliationLoanPlan[]
  cardPlans?: ReconciliationCardPlan[]
}

export function withThirdPartyAsBankMovements(state: ReconciliationState): ReconciliationState {
  return {
    ...state,
    movements: state.movements.map((m) =>
      m.internalKind === THIRD_PARTY_KIND ? { ...m, isInternal: false, linked: true } : m
    ),
  }
}

export type ReconciliationRecurringTemplate = Omit<
  RecurringTemplate, "baseAmount" | "startDate" | "endDate"
> & {
  baseAmount: string
  startDate: string
  endDate: string | null
  transactions: { id: string; periodKey: string | null }[]
}

export type ReconciliationIncomeSource = {
  id: string
  name: string
  categoryId: string
  currency: string
  amount: number
  dayOfMonth: number
  startsOn: string
  endsOn: string | null
  amounts: { month: string; amount: number }[]
}

export type ReconciliationLoanPlan = {
  id: string
  currency: string
  categoryId: string
  totalAmount: number
  installmentsCount: number
  updatedAt: string
  items: {
    id: string
    index: number
    amount: number
    dueDate: string
    transactionId: string | null
    paidOutsideApp: boolean
    updatedAt: string
  }[]
}

export type LoanCorrectionInput = {
  planId: string
  totalAmount: number
  evidence: string
  items: { itemId: string; amount: number }[]
}
export type ReconciliationLoanCorrection = {
  before: ReconciliationLoanPlan
  after: ReconciliationLoanPlan
  evidence: string
  outstandingBefore: number
  outstandingAfter: number
}

export type ReconciliationCardPlan = ReconciliationLoanPlan & {
  sourceTransactionId: string
}

export type CardCorrectionInput = {
  planId: string
  totalAmount: number
  evidence: string
  items: { itemId: string; amount: number }[]
}

export type ReconciliationCardCorrection = {
  before: ReconciliationCardPlan
  after: ReconciliationCardPlan
  evidence: string
  outstandingBefore: number
  outstandingAfter: number
}

type SettledFields = {
  date: string
  description: string
  amount: number
  currency: string
  categoryId: string | null
  evidence: string
  recurringTemplateId?: string
  periodKey?: string
}
export type ReconciliationCorrection = {
  before: ReconciliationMovement
  after: ReconciliationMovement &
    SettledFields & {
      transactionId: string
      settleRecurringCharge?: boolean
      correctedLoanPlanId?: string
    }
}
export type ReconciliationAddition = SettledFields & {
  direction: string
  isInternal: boolean
  bucketId: string
  creditKind?: CreditKind | null
  internalKind?: InternalKind | null
  reversedCharge?: Pick<SettledFields, "date" | "description" | "amount" | "currency">
  reversalOfId?: string | null
  incomeSourceId?: string | null
  distinctFrom?: { transactionId: string; evidence: string }[]
}
export type ReconciliationProjectedBucket = {
  id: string
  kind: string
  currency: string
  limit: number
  used: number
  available: number
}

export const STATEMENT_ROW_KINDS = [
  "purchase",
  "fee",
  "income",
  "reimbursement",
  "reversal",
  "overdraft_draw",
  "overdraft_payment",
  "own_transfer",
  "transfer",
  "card_payment",
  "installment",
] as const
export type StatementRowKind = (typeof STATEMENT_ROW_KINDS)[number]

export function needsTransferReview(row: {
  kind: StatementRowKind
  direction: string
  description: string
}): boolean {
  if (row.direction !== "credit") return false
  if (row.kind === "transfer") return true
  if (!["own_transfer", "income", "reimbursement"].includes(row.kind)) return false
  const text = normalizeMerchant(row.description)
  if (row.kind === "own_transfer")
    return !/(?:CUENTAS?PROPIAS?|ENTREMISCUENTAS|TRASPASOPROPIO|TRASPASODESDECTA[0-9]+)/.test(text)
  return /^(?:ABONO)?(?:TRANSF(?:ERENCIA)?|TRASPASO|TEF)(?:RECIBID[AO]|ENTRANTE)?$/.test(text)
}

export type ReconciliationRetention = {
  before: ReconciliationMovement
  evidence: string
}

export interface StatementReader {
  read(
    file: { name: string; type: string; data: Uint8Array },
    context: { accountType: string; buckets: { kind: string; currency: string }[] }
  ): Promise<unknown>
}

export class StatementReadError extends Error {
  constructor(message = "No se pudo leer la cartola") {
    super(message)
    this.name = "StatementReadError"
  }
}

export class StalePreviewError extends Error {
  constructor(
    message = "Los datos cambiaron desde la previsualización; repite el dry run"
  ) {
    super(message)
    this.name = "StalePreviewError"
  }
}

export class ReconciliationNotSavedError extends Error {
  constructor(reason?: string, cause?: unknown) {
    super(
      `No se guardó nada en este intento${reason ? `: ${reason}` : ". Vuelve a previsualizar antes de aplicarla"}`,
      { cause }
    )
    this.name = "ReconciliationNotSavedError"
  }
}

export type BankReconciliationPlan = {
  corrections: ReconciliationCorrection[]
  additions: ReconciliationAddition[]
  retentions: ReconciliationRetention[]
  loanCorrections: ReconciliationLoanCorrection[]
  cardCorrections: ReconciliationCardCorrection[]
  projectedBuckets: ReconciliationProjectedBucket[]
  replayedIds: string[]
  inferredCash?: Pick<ReconciliationMovement, "id" | "description" | "amount" | "currency" | "date" | "direction">[]
  snapshotAt: string
  source: string
}
export type ReconciliationBucketSnapshot = ReconciliationProjectedBucket & {
  asOf: string | null
}

export interface BankReconciliationTx {
  findReceipt(
    userId: string,
    token: string
  ): Promise<{ input: unknown; result: unknown } | null>
  loadState(
    userId: string,
    accountId: string
  ): Promise<{
    state: ReconciliationState
    version: unknown
    beforeBuckets: ReconciliationBucketSnapshot[]
  } | null>
  apply(
    userId: string,
    input: { accountId: string },
    plan: BankReconciliationPlan & {
      beforeBuckets: ReconciliationBucketSnapshot[]
    },
    token: string,
    now: Date
  ): Promise<unknown>
}

export interface BankReconciliationStore {
  withUserLock<T>(
    userId: string,
    fn: (tx: BankReconciliationTx) => Promise<T>
  ): Promise<T>
}

export function canCorrectMetadata(tx: {
  origin?: string | null
  externalId: string | null
  installmentItemId?: string | null
  recurringTemplateId?: string | null
}): boolean {
  return !isFromBank(tx) && tx.externalId === null && !tx.installmentItemId && !tx.recurringTemplateId
}

export function canReconcileCorrection(
  movement: Pick<
    ReconciliationMovement,
    | "status"
    | "direction"
    | "isInternal"
    | "linked"
    | "recurringOnly"
    | "reimbursementAmount"
  >
): boolean {
  return (
    movement.status === "confirmed" &&
    !movement.isInternal &&
    !movement.reimbursementAmount &&
    (!movement.linked ||
      (!!movement.recurringOnly && movement.direction === "debit"))
  )
}

export function normalizeMerchant(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
}

export type BankMovementKey = {
  date: string
  direction: string
  amount: number
  currency: string
  description: string
}

export function isSameBankMovement(
  a: BankMovementKey,
  b: BankMovementKey,
  opts: {
    days: number
    match: "amount" | "amountOrDescription" | "amountAndDescription"
  }
): boolean {
  if (a.direction !== b.direction) return false
  if (Math.abs(Date.parse(a.date) - Date.parse(b.date)) > opts.days * 86400000)
    return false
  const amount = a.currency === b.currency && a.amount === b.amount
  if (opts.match === "amount") return amount
  const merchant = equivalentBankText(a.description, b.description)
  return opts.match === "amountOrDescription"
    ? amount || merchant
    : amount && merchant
}

export const STATEMENT_PAIR_DAYS = 5

type DuplicateCandidate = BankMovementKey &
  Partial<Pick<ReconciliationMovement, "status" | "origin" | "recurringOnly" | "internalKind" | "isInternal">>

export function isPendingRecurring(
  movement: Partial<Pick<ReconciliationMovement, "status" | "origin" | "recurringOnly">>
): boolean {
  return movement.status === "pending" && movement.origin === "system" && !!movement.recurringOnly
}

export function isReconciliationDuplicate(a: DuplicateCandidate, b: DuplicateCandidate): boolean {
  if (isPendingRecurring(b)) return false
  if (
    a.isInternal && b.isInternal &&
    a.internalKind === "overdraft_draw" && b.internalKind === "overdraft_draw" &&
    a.currency === b.currency && a.amount !== b.amount
  ) return false
  return isSameBankMovement(a, b, { days: STATEMENT_PAIR_DAYS, match: "amountOrDescription" })
}

export function isDuplicateAddition(a: BankMovementKey, b: BankMovementKey): boolean {
  if (a.currency === b.currency && a.amount !== b.amount) return false
  return isReconciliationDuplicate(a, b)
}

export type EmailNoticeDecision =
  | { kind: "keep" }
  | { kind: "link"; id: string }
  | { kind: "ambiguous" }
  | { kind: "create" }
  | { kind: "update" }

export function decideEmailNotice(
  notice: BankMovementKey,
  previous: { reconciled: boolean } | null,
  nearby: (BankMovementKey & { id: string; linked?: boolean })[]
): EmailNoticeDecision {
  if (previous)
    return previous.reconciled ? { kind: "keep" } : { kind: "update" }
  const candidates = nearby.filter((c) =>
    isSameBankMovement(notice, c, {
      days: STATEMENT_PAIR_DAYS,
      match: c.linked ? "amountAndDescription" : "amountOrDescription",
    })
  )
  if (
    candidates.length === 1 &&
    !candidates[0].linked &&
    isSameBankMovement(notice, candidates[0], {
      days: STATEMENT_PAIR_DAYS,
      match: "amountAndDescription",
    })
  )
    return { kind: "link", id: candidates[0].id }
  return candidates.length ? { kind: "ambiguous" } : { kind: "create" }
}
