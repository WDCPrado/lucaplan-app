import type { EmailEventSource, EmailEvent } from "./mailbox-reading.ts"

export type LunaEvidence = {
  id: string
  kind: "amount" | "date" | "account" | "card" | "primary"
  scope: "origin" | "destination" | "general"
  words: string[]
  currency: "CLP" | "USD" | null
}

export type LunaInput = {
  fragment?: string
  ambiguous?: boolean
  noticeState?: "credit" | "order" | "conflict" | null
  recipientBank?: string | null
  bank: string
  words: string[]
  evidence: LunaEvidence[]
}

export interface LunaProvider {
  read(input: LunaInput, guard?: () => Promise<void>): Promise<unknown>
}

export type LunaProposal = {
  kind:
    | "expense"
    | "internal_payment"
    | "credit"
    | "order"
    | "skip"
    | "conflict"
    | "incomplete"
  source: EmailEventSource | null
  amount: string | null
  date: string | null
  instrument: string | null
  cashAccount: string | null
  cashAmount: string | null
  paymentTarget: EmailEvent["paymentTarget"]
}

const sources = [
  "cargo_cuenta",
  "compra_tarjeta",
  "transferencia",
  "transferencia_fondos",
  "pago_tarjeta",
  "pago_linea",
  "pago_credito_consumo",
]
const kinds = [
  "expense",
  "internal_payment",
  "credit",
  "order",
  "skip",
  "conflict",
  "incomplete",
]
const fields = [
  "kind",
  "source",
  "amount",
  "date",
  "instrument",
  "cashAccount",
  "cashAmount",
  "paymentTarget",
]

export function lunaProposal(value: unknown): LunaProposal | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (
    Object.keys(row).length !== fields.length ||
    fields.some((key) => !(key in row))
  )
    return null
  if (typeof row.kind !== "string" || !kinds.includes(row.kind)) return null
  if (
    row.source !== null &&
    (typeof row.source !== "string" || !sources.includes(row.source))
  )
    return null
  if (
    row.paymentTarget !== null &&
    (typeof row.paymentTarget !== "string" ||
      !["credit_national", "credit_international", "overdraft"].includes(
        row.paymentTarget
      ))
  )
    return null
  for (const key of [
    "amount",
    "date",
    "instrument",
    "cashAccount",
    "cashAmount",
  ])
    if (
      row[key] !== null &&
      (typeof row[key] !== "string" || !/^e\d{1,3}$/.test(row[key]))
    )
      return null
  return row as LunaProposal
}

export const refundOperation =
  /\b(?:(?:(?:a[uú]n )?(?:no|nunca|tampoco) )?(?:te (?:devolvimos|reembolsamos)|(?:te )?hemos (?:devuelto|reembolsado))|(?:reembolso|devoluci[oó]n) (?:de|por) (?:(?:tu|la) )?compra)\b/i

export function transactionAmount(entry: Pick<LunaEvidence, "kind" | "words">) {
  return (
    entry.kind === "amount" &&
    !entry.words.some((word) =>
      ["saldo", "cupo", "disponible", "comision"].includes(word)
    )
  )
}

export function lunaEvidenceProblem(
  input: LunaInput,
  proposal: LunaProposal,
  operationText = ""
): "incomplete" | "conflict" | null {
  if (["skip", "conflict", "incomplete"].includes(proposal.kind)) return null
  const get = (id: string | null) =>
    input.evidence.find((entry) => entry.id === id)
  const amount = get(proposal.amount)
  const date = get(proposal.date)
  const instrument = get(proposal.instrument)
  if (amount?.kind !== "amount" || date?.kind !== "date" || !instrument)
    return "incomplete"
  if (input.ambiguous)
    return proposal.kind === "credit" || proposal.kind === "order"
      ? "incomplete"
      : "conflict"
  if (!transactionAmount(amount)) return "incomplete"
  if (
    input.evidence.some(
      (row) => transactionAmount(row) && row.currency !== amount.currency
    ) &&
    !(proposal.source === "pago_tarjeta" && amount.currency === "USD")
  )
    return "conflict"
  const words = input.words.join(" ")
  const credit = proposal.kind === "credit"
  const order = proposal.kind === "order"
  if (input.noticeState === "conflict") return "conflict"
  if (credit || order) {
    if (input.noticeState && input.noticeState !== proposal.kind)
      return "conflict"
    if (
      proposal.source !== null ||
      proposal.paymentTarget !== null ||
      proposal.cashAccount !== null ||
      proposal.cashAmount !== null
    )
      return "conflict"
    if (instrument.kind !== "account") return "incomplete"
    if (
      credit &&
      ((input.noticeState !== "credit" &&
        !/\b(abono|abonado|abonada|recibiste|recibida|recibido|recibidos)\b/.test(
          words
        )) ||
        instrument.scope !== "destination")
    )
      return "incomplete"
    if (
      order &&
      (!/\b(orden|ordenada|programada|programado|pendiente|instruido|enviado|efectuado|realizo)\b/.test(
        words
      ) ||
        instrument.scope !== "destination")
    )
      return "incomplete"
    return null
  }
  if (input.noticeState === "credit" || input.noticeState === "order")
    return "conflict"
  if (refundOperation.test(operationText)) return "conflict"
  if (
    /\b(orden|programada|programado|pendiente)\b/.test(words) &&
    !/\b(realizada|realizado|abonado|abonada|cargado)\b/.test(words)
  )
    return "conflict"
  if (!proposal.source) return "incomplete"
  if (/\b(rechazada|rechazado|fallida|fallido|anulada|anulado)\b/.test(words))
    return "conflict"
  if (proposal.source === "pago_tarjeta") {
    const cash = get(proposal.cashAccount)
    const paid = get(proposal.cashAmount)
    if (
      proposal.kind !== "internal_payment" ||
      instrument.kind !== "card" ||
      cash?.kind !== "account" ||
      cash.scope === "destination" ||
      paid?.kind !== "amount" ||
      paid.currency !== "CLP"
    )
      return "incomplete"
    if (
      !/\b(pagado|pagaste|pago|pagada)\b/.test(amount.words.join(" ")) ||
      !/\b(pagado|pagaste|pago|pagada|cargo|cargado)\b/.test(
        paid.words.join(" ")
      )
    )
      return "incomplete"
    if (!transactionAmount(paid)) return "incomplete"
    if (
      proposal.paymentTarget !==
      (amount.currency === "USD" ? "credit_international" : "credit_national")
    )
      return "conflict"
    if (amount.currency === "CLP" && proposal.amount !== proposal.cashAmount)
      return "incomplete"
    return null
  }
  if (proposal.cashAccount !== null || proposal.cashAmount !== null)
    return "conflict"
  if (proposal.source === "compra_tarjeta") {
    if (
      instrument.kind !== "card" ||
      proposal.kind !== "expense" ||
      proposal.paymentTarget !== null ||
      !/\b(compra|compraste|comprado)\b/.test(words)
    )
      return "incomplete"
    return null
  }
  if (amount.currency !== "CLP") return "incomplete"
  if (instrument.kind !== "account" && instrument.kind !== "primary")
    return "incomplete"
  if (instrument.kind === "primary" && input.bank !== "machbank")
    return "incomplete"
  if (instrument.scope === "destination") return "conflict"
  if (
    ["transferencia", "transferencia_fondos"].includes(proposal.source) &&
    (instrument.scope !== "origin" ||
      !/\b(transferencia|transferencias|transferiste|traspaso)\b/.test(words))
  )
    return "incomplete"
  if (
    /\b(abono|abonado|abonada|recibiste|recibida|recibido)\b/.test(words) &&
    !/\b(cargo|cargado|realizaste|enviaste|hicimos)\b/.test(words)
  )
    return "conflict"
  if (proposal.source === "pago_linea") {
    if (
      proposal.kind !== "internal_payment" ||
      proposal.paymentTarget !== "overdraft" ||
      !/\b(linea)\b/.test(words) ||
      !amount.words.some((word) => ["pago", "pagado", "pagaste"].includes(word))
    )
      return "incomplete"
  } else if (proposal.kind !== "expense" || proposal.paymentTarget !== null)
    return "conflict"
  if (
    proposal.source === "pago_credito_consumo" &&
    (!/\b(consumo)\b/.test(words) || !amount.words.includes("pagado"))
  )
    return "incomplete"
  if (
    proposal.source === "cargo_cuenta" &&
    !/\b(cargo|cargado|compra|compraste|giro|recarga|pago|pagaste)\b/.test(
      words
    )
  )
    return "incomplete"
  return null
}
