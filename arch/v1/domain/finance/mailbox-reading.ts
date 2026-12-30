import { compareInstrument } from "./email-source.ts"
import type { Money } from "./money.ts"

export type EmailInstrumentRef =
  | { kind: "checking"; ref: string }
  | { kind: "credit_card"; last4: string }
  | { kind: "primary_checking" }

export type EmailEventKind = "expense" | "internal_payment"

export type EmailEventSource =
  | "cargo_cuenta"
  | "compra_tarjeta"
  | "transferencia"
  | "transferencia_fondos"
  | "pago_tarjeta"
  | "pago_linea"
  | "pago_credito_consumo"

export type EmailEvent = {
  kind: EmailEventKind
  source: EmailEventSource
  amount: Money
  date: Date
  receivedAt: Date
  description: string
  instrument: EmailInstrumentRef | null
  destination?: { bankKey: string; accountNumber: string; rut: string | null }
  paymentTarget: "credit_national" | "credit_international" | "overdraft" | null
  cashLeg: { ref: string; amount: Money } | null
  tefId: string | null
  externalId: string
}

export const READING_MODES = ["rules", "luna", "both"] as const
export type ReadingMode = (typeof READING_MODES)[number]

export type TransferNotice = {
  bank: string
  ref: string
  amount: Money
  date: Date
  state: "credit" | "order"
}

export type ReaderResult =
  | { kind: "event"; event: EmailEvent }
  | { kind: "transfer"; transfer: TransferNotice }
  | {
      kind: "review"
      reason: "conflict" | "unavailable" | "incomplete"
      issues?: string[]
    }
  | { kind: "skip" }

export type ReadingReason =
  | "credit"
  | "order"
  | "conflict"
  | "unavailable"
  | "incomplete"
  | "unmatched"

export type ReadingPreference = {
  readingMode: ReadingMode
  lunaSince: Date | null
  transfersSince: Date | null
}

export type ReadingSummary = {
  id: string
  reason: ReadingReason
  senderBank: string
  targetBank: string | null
  last4: string | null
  amount: string | null
  currency: string | null
  date: string | null
  receivedAt: string
  issues?: string[]
  revision?: number
  corrected?: boolean
}

export type ReadingStatus = {
  permissionVersion: string
  issuers: string[]
  mode: ReadingMode
  externalTransfers: boolean
  lunaAvailable: boolean
  pending: ReadingSummary[]
  pendingCount: number
}

export type StoredReading = {
  messageKey: string
  issues?: string[]
  reason: ReadingReason | "processed"
  senderBank: string
  targetBank?: string
  last4?: string
  amount?: string
  currency?: string
  date?: Date
  receivedAt: Date
}

export type PendingReading = StoredReading & {
  id: string
  revision: number
  correctedAccountId: string | null
}

export interface MailboxReadingStore {
  getPending?(
    userId: string,
    mailboxId: string,
    id: string
  ): Promise<PendingReading | null>
  correct?(
    userId: string,
    mailboxId: string,
    id: string,
    revision: number,
    correction: {
      correctedAccountId: string
      targetBank: string
      last4: string
      amount: string
      currency: string
      date: Date
    }
  ): Promise<void>
  change(
    userId: string,
    mailboxId: string,
    expected: ReadingPreference,
    updated: ReadingPreference
  ): Promise<void>
  dismiss(userId: string, mailboxId: string, id: string): Promise<void>
  pending(
    userId: string,
    mailboxId: string
  ): Promise<Pick<ReadingStatus, "pending" | "pendingCount">>
  known(
    userId: string,
    mailboxId: string,
    keys: string[],
    history: boolean
  ): Promise<Set<string>>
  save(
    userId: string,
    mailboxId: string,
    records: StoredReading[]
  ): Promise<number>
}

function sameRef(a: string, b: string) {
  return (
    compareInstrument(
      { kind: "checking", ref: a },
      { kind: "checking", ref: b }
    ) === "same"
  )
}

function sameInstrument(
  a: EmailInstrumentRef | null,
  b: EmailInstrumentRef | null
) {
  if (a?.kind === "checking" && b?.kind === "checking")
    return sameRef(a.ref, b.ref)
  if (a?.kind === "credit_card" && b?.kind === "credit_card")
    return a.last4 === b.last4
  return a?.kind === b?.kind
}

export function sameEvent(a: EmailEvent, b: EmailEvent) {
  const left = a.cashLeg,
    right = b.cashLeg
  return (
    a.kind === b.kind &&
    a.source === b.source &&
    a.date.getTime() === b.date.getTime() &&
    a.amount.toString() === b.amount.toString() &&
    sameInstrument(a.instrument, b.instrument) &&
    a.paymentTarget === b.paymentTarget &&
    (left && right
      ? sameRef(left.ref, right.ref) &&
        left.amount.toString() === right.amount.toString()
      : left === right) &&
    a.destination?.bankKey === b.destination?.bankKey &&
    a.destination?.accountNumber === b.destination?.accountNumber &&
    (a.destination?.rut ?? null) === (b.destination?.rut ?? null)
  )
}

const conflict: ReaderResult = { kind: "review", reason: "conflict" }

export function compareReadings(
  first: ReaderResult,
  second: ReaderResult
): ReaderResult {
  if (
    (first.kind === "review" && first.reason === "conflict") ||
    (second.kind === "review" && second.reason === "conflict")
  )
    return conflict
  if (first.kind === "skip") return second
  if (second.kind === "skip") return first
  if (first.kind === "review")
    return second.kind === "review" && first.reason === "unavailable"
      ? first
      : second
  if (second.kind === "review") return first
  if (first.kind === "event" && second.kind === "event")
    return sameEvent(first.event, second.event) ? first : conflict
  if (first.kind === "transfer" && second.kind === "transfer") {
    const a = first.transfer,
      b = second.transfer
    return a.bank === b.bank &&
      sameRef(a.ref, b.ref) &&
      a.state === b.state &&
      a.amount.toString() === b.amount.toString() &&
      a.date.getTime() === b.date.getTime()
      ? first
      : conflict
  }
  return conflict
}
