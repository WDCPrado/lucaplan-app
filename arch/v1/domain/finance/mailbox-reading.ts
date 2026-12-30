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
  | { kind: "review"; reason: "conflict" | "unavailable" | "incomplete" }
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
}

export type ReadingStatus = {
  mode: ReadingMode
  externalTransfers: boolean
  lunaAvailable: boolean
  pending: ReadingSummary[]
  pendingCount: number
}
