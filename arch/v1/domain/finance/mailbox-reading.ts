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
  | { kind: "transfer"; transfer: TransferNotice; ignoredBankText?: boolean }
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
  lunaContextSince?: Date | null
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
  lunaContext?: boolean
  pending: ReadingSummary[]
  pendingCount: number
}

export type StoredReading = {
  messageKey: string
  incomingTransfer?: boolean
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

export function isAmbiguousReading(
  notice: Pick<
    PendingReading,
    "reason" | "amount" | "currency" | "date" | "correctedAccountId"
  >
) {
  if (notice.correctedAccountId) return false
  return (
    notice.reason === "conflict" ||
    !notice.amount ||
    !notice.currency ||
    !notice.date
  )
}

export interface MailboxReadingStore {
  pendingPage?(
    userId: string,
    sources: {
      mailboxId: string
      linkedSenders: string[]
      transferSenders: string[]
    }[],
    page: { offset: number; limit: number }
  ): Promise<{
    pendingCount: number
    pending: {
      mailboxId: string
      incomingTransfer: boolean
      summary: ReadingSummary
    }[]
  }>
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
  dismiss(
    userId: string,
    mailboxId: string,
    id: string,
    revision: number
  ): Promise<void>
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

function differences(
  a: EmailEvent | TransferNotice,
  b: EmailEvent | TransferNotice
) {
  const issues = new Set<string>()
  if (a.amount.toString() !== b.amount.toString()) issues.add("reader_amount")
  if (a.date.getTime() !== b.date.getTime()) issues.add("reader_date")
  if ("ref" in a && "ref" in b) {
    if (a.bank !== b.bank || !sameRef(a.ref, b.ref))
      issues.add("reader_account")
    if (a.state !== b.state) issues.add("reader_kind")
  } else if ("instrument" in a && "instrument" in b) {
    if (
      !sameInstrument(a.instrument, b.instrument) ||
      a.destination?.bankKey !== b.destination?.bankKey ||
      a.destination?.accountNumber !== b.destination?.accountNumber ||
      (a.destination?.rut ?? null) !== (b.destination?.rut ?? null)
    )
      issues.add("reader_account")
    if (
      a.kind !== b.kind ||
      a.source !== b.source ||
      a.paymentTarget !== b.paymentTarget
    )
      issues.add("reader_kind")
    if (a.cashLeg && b.cashLeg) {
      if (!sameRef(a.cashLeg.ref, b.cashLeg.ref)) issues.add("reader_account")
      if (a.cashLeg.amount.toString() !== b.cashLeg.amount.toString())
        issues.add("reader_amount")
    } else if (a.cashLeg !== b.cashLeg) issues.add("reader_account")
  } else issues.add("reader_kind")
  return [...issues]
}

export function sameEvent(a: EmailEvent, b: EmailEvent) {
  return differences(a, b).length === 0
}

export function compareReadings(
  first: ReaderResult,
  second: ReaderResult
): ReaderResult {
  if (first.kind === "skip") return second
  if (second.kind === "skip") return first
  if (first.kind === "review" && second.kind === "review") {
    const result =
      first.reason === "conflict" ||
      (first.reason === "unavailable" && second.reason !== "conflict")
        ? first
        : second
    if (!first.issues?.length) return result
    const issues = new Set([...first.issues, ...(second.issues ?? [])])
    if (second.reason === "conflict" && !second.issues?.length)
      issues.add("reader_conflict")
    if (second.reason === "unavailable") issues.add("unavailable")
    return { ...result, issues: [...issues] }
  }
  if (first.kind === "review")
    return first.reason === "conflict" ? first : second
  if (second.kind === "review")
    return second.reason === "conflict" ? second : first
  const issues = differences(
    first.kind === "event" ? first.event : first.transfer,
    second.kind === "event" ? second.event : second.transfer
  )
  return issues.length ? { kind: "review", reason: "conflict", issues } : first
}
