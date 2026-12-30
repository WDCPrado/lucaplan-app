import type { CreditKind, Direction, MovementStatus, TransactionOrigin } from "./finance.domain.ts"
import { Money, type CurrencyCode } from "./money.ts"

export const THIRD_PARTY_KIND = "third_party"
export const THIRD_PARTY_ACCOUNT_TYPES = ["checking", "savings", "wallet"]

export type ThirdPartyEntryKind = "received" | "returned" | "spent"
export type ThirdPartyFundStatus = "pending" | "partial" | "returned" | "voided"

export type ThirdPartyEntry = {
  id: string
  fundId: string
  transactionId: string | null
  kind: ThirdPartyEntryKind
  amount: Money
  date: string
  description: string
  evidence: string
  channel: ThirdPartyChannel
  origin: TransactionOrigin | null
  createdAt: Date
  voidedAt: Date | null
  voidReason: string | null
}

export type ThirdPartyChannel = "app" | "assistant"

export type ThirdPartyFund = {
  id: string
  userId: string
  accountId: string
  party: string
  purpose: string
  currency: CurrencyCode
  createdAt: Date
  entries: ThirdPartyEntry[]
}

export type ThirdPartyMovement = {
  id: string
  userId: string
  accountId: string
  date: string
  description: string
  amount: Money
  direction: Direction
  status: MovementStatus
  isInternal: boolean
  internalKind: string | null
  origin: TransactionOrigin
  creditKind: CreditKind | null
  categoryId: string | null
  incomeSourceId: string | null
  reviewed: boolean
  recurring: boolean
  installment: boolean
  reimbursed: Money
}

export type MovementClassification = Pick<
  ThirdPartyMovement,
  "creditKind" | "categoryId" | "incomeSourceId" | "reviewed"
>

export class ThirdPartyFundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ThirdPartyFundError"
  }
}

export class ThirdPartyFundNotFoundError extends Error {
  constructor(message = "El fondo de terceros no existe o no es tuyo") {
    super(message)
    this.name = "ThirdPartyFundNotFoundError"
  }
}

export class ThirdPartyMovementLockedError extends Error {
  constructor() {
    super("Este movimiento es de un fondo de terceros. Quítalo del fondo antes de cambiarlo")
    this.name = "ThirdPartyMovementLockedError"
  }
}

export function assertNotThirdParty(tx: { internalKind?: string | null }): void {
  if (tx.internalKind === THIRD_PARTY_KIND) throw new ThirdPartyMovementLockedError()
}

const active = (entries: readonly ThirdPartyEntry[]) => entries.filter((e) => !e.voidedAt)

export function fundTotals(fund: Pick<ThirdPartyFund, "currency" | "entries">) {
  const entries = active(fund.entries)
  const sum = (kind: ThirdPartyEntryKind) =>
    entries.filter((e) => e.kind === kind).reduce((total, e) => total.add(e.amount), Money.zero(fund.currency))
  const received = sum("received")
  const returned = sum("returned")
  const spent = sum("spent")
  const outstanding = received.subtract(returned).subtract(spent)
  const status: ThirdPartyFundStatus = !entries.length
    ? "voided"
    : outstanding.isZero
      ? "returned"
      : returned.isPositive || spent.isPositive
        ? "partial"
        : "pending"
  return { received, returned, spent, outstanding, status }
}

export function unreflectedDeposits(
  funds: readonly Pick<ThirdPartyFund, "entries">[],
  currency: CurrencyCode,
  reconciledDay: string | null
): Money {
  return funds
    .flatMap((f) => active(f.entries))
    .filter((e) => e.kind === "received" && e.origin === "receipt" && (!reconciledDay || e.date > reconciledDay))
    .reduce((total, e) => total.add(e.amount), Money.zero(currency))
}

export function custodyPosition(input: { bankBalance: Money; unreflected: Money; reserved: Money }) {
  const inBank = input.bankBalance.add(input.unreflected)
  const ownCash = inBank.subtract(input.reserved)
  return {
    ...input,
    inBank,
    ownCash,
    shortfall: ownCash.isNegative ? ownCash.negate() : Money.zero(ownCash.currency),
  }
}

export function movementRejection(movement: ThirdPartyMovement): string | null {
  if (movement.internalKind === THIRD_PARTY_KIND) return "Este movimiento ya está en un fondo de terceros"
  if (movement.status !== "confirmed") return "Solo un movimiento confirmado puede ir a un fondo de terceros"
  if (movement.origin === "system") return "Lo creó la app, no el banco. Usa el movimiento real"
  if (movement.isInternal) return "Es un traspaso o ajuste interno, no plata de un tercero"
  if (movement.creditKind === "reversal") return "Es la anulación de un cargo, no plata de un tercero"
  if (movement.reimbursed.isPositive) return "Tiene un reembolso vinculado. Deshazlo primero"
  if (movement.installment) return "Es parte de un plan de cuotas. Desvincúlalo primero"
  if (movement.recurring) return "Es el cobro de una recurrente. Desvincúlalo primero"
  return null
}

export function spendingRejection(movement: ThirdPartyMovement, amount: Money): string | null {
  if (movement.direction !== "debit") return "Solo un gasto se puede pagar con plata de un tercero"
  const rejection = movementRejection({
    ...movement,
    recurring: false,
    installment: false,
    reimbursed: Money.zero(movement.amount.currency),
  })
  if (rejection) return rejection
  return amount.compare(movement.amount.subtract(movement.reimbursed)) > 0
    ? "El monto supera lo que queda de ese gasto"
    : null
}

export function withdrawalRejection(fund: ThirdPartyFund, amount: Money): string | null {
  const { outstanding } = fundTotals(fund)
  if (amount.compare(outstanding) <= 0) return null
  return outstanding.isPositive
    ? "El monto supera lo que queda por devolver en este fondo"
    : "Este fondo no tiene plata por devolver"
}

export function voidRejection(fund: ThirdPartyFund, entry: ThirdPartyEntry): string | null {
  if (entry.kind !== "received") return null
  return fundTotals(fund).outstanding.compare(entry.amount) < 0
    ? "Ya devolviste o usaste parte de este abono. Quita primero esas salidas"
    : null
}

const nameKey = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim()

export function sameFund(
  fund: Pick<ThirdPartyFund, "party" | "purpose">,
  party: string,
  purpose: string
): boolean {
  return nameKey(fund.party) === nameKey(party) && nameKey(fund.purpose) === nameKey(purpose)
}

export type ThirdPartyAccount = {
  id: string
  userId: string
  accountType: string
  currency: CurrencyCode
  active: boolean
}

export type NewThirdPartyEntry = Pick<
  ThirdPartyEntry,
  "kind" | "amount" | "date" | "description" | "evidence" | "channel"
> & {
  fundId: string
  userId: string
  accountId: string
  transactionId: string
  previous: MovementClassification | null
}

export interface ThirdPartyFundTx {
  findMovement(userId: string, id: string): Promise<ThirdPartyMovement | null>
  findAccount(userId: string, id: string): Promise<ThirdPartyAccount | null>
  findReceipt(
    accountId: string,
    key: string
  ): Promise<{ transactionId: string; entry: ThirdPartyEntry | null; recordedDate: string | null } | null>
  hasSimilarCredit(accountId: string, amount: Money, date: string): Promise<boolean>
  createReceipt(input: {
    userId: string
    accountId: string
    key: string
    date: string
    description: string
    amount: Money
    evidence: string
  }): Promise<ThirdPartyMovement>
  listFunds(userId: string, accountId: string): Promise<ThirdPartyFund[]>
  findFund(userId: string, id: string): Promise<ThirdPartyFund | null>
  createFund(input: Pick<ThirdPartyFund, "userId" | "accountId" | "party" | "purpose" | "currency">): Promise<ThirdPartyFund>
  addEntry(input: NewThirdPartyEntry): Promise<ThirdPartyEntry>
  voidEntry(userId: string, entry: ThirdPartyEntry, reason: string): Promise<void>
}

export interface ThirdPartyFundRepository {
  listByUser(userId: string): Promise<ThirdPartyFund[]>
  findMovement(userId: string, id: string): Promise<ThirdPartyMovement | null>
  transaction<T>(work: (tx: ThirdPartyFundTx) => Promise<T>): Promise<T>
}
