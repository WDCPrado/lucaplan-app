import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import {
  cleanupName,
  destinationSection,
  parseTransferDestination,
  transferField,
  transferName,
  dayOf,
  emailEvent,
  htmlToText,
  labeled,
  normalizeSubject,
  originSection,
  parseAccountRef,
  parseCardLast4,
  parseClp,
  parseUsd,
  type ParsedEmail,
} from "./bank-email-map.ts"


export const BICE_SENDER = "reply@info.bice.cl"

const SUBJECT_TRANSFERENCIA = "hicimos la transferencia"
const SUBJECT_PAGO_COMERCIO_PREFIX = "enviamos tu pago a "
const SUBJECT_PAGO_TARJETA =
  /^confirmaci[oó]n del pago de tarjeta de cr[eé]dito$/
const SUBJECT_ABONOS = [
  "recibiste una transferencia",
  "aviso de transferencia de fondos",
]


export function parseOperacionId(text: string): string | null {
  const m = text.match(/n[uú]mero de operaci[oó]n[\s:|*-]*([A-Za-z0-9]{5,})/i)
  return m ? m[1] : null
}

const MESES = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
]

export function parseBiceDate(text: string, receivedAt: Date): Date {
  const m = text.match(
    /\b(\d{1,2})\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*\.?\s+(\d{4})\b/i
  )
  if (!m) return dayOf(receivedAt)
  const month = MESES.indexOf(m[2].toLowerCase())
  const date = new Date(Date.UTC(Number(m[3]), month, Number(m[1])))
  return Number.isNaN(date.getTime()) ? dayOf(receivedAt) : date
}

function parseDestinatario(text: string): string | null {
  return transferName(transferField(destinationSection(text) ?? "", "nombre"))
}

function parseMedioDePago(text: string): string | null {
  const m = text.match(/medio de pago[\s:|*-]*cuenta[^\d]{0,20}(\d{5,})/i)
  return m ? m[1] : null
}


export function parseBiceEmail(msg: BankEmailMessage): ParsedEmail {
  if (msg.from.trim().toLowerCase() !== BICE_SENDER)
    return { ok: false, reason: "remitente_desconocido" }

  const subject = normalizeSubject(msg.subject)
  const text = htmlToText(msg.htmlBody)
  const date = parseBiceDate(text, msg.receivedAt)

  if (subject === SUBJECT_TRANSFERENCIA) {
    const amount = parseClp(labeled(text, "monto") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    const ref = parseAccountRef(originSection(text))
    if (!ref) return { ok: false, reason: "sin_instrumento" }
    const destinatario = parseDestinatario(text)
    return emailEvent({
      date,
      txnId: parseOperacionId(text),
      tefId: null,
      kind: "expense",
      source: "transferencia",
      destination: parseTransferDestination(destinationSection(text)),
      amount,
      description: destinatario
        ? `Transferencia a ${destinatario}`
        : "Transferencia a terceros",
      instrument: { kind: "checking", ref },
      paymentTarget: null,
      msg,
    })
  }

  if (subject.startsWith(SUBJECT_PAGO_COMERCIO_PREFIX)) {
    const amount = parseClp(labeled(text, "monto") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    const ref = parseAccountRef(originSection(text))
    if (!ref) return { ok: false, reason: "sin_instrumento" }
    const comercio = cleanupName(
      msg.subject.trim().slice(SUBJECT_PAGO_COMERCIO_PREFIX.length)
    )
    return emailEvent({
      date,
      txnId: parseOperacionId(text),
      tefId: null,
      kind: "expense",
      source: "transferencia_fondos",
      amount,
      description: comercio ? `Pago a ${comercio}` : "Pago a un comercio",
      instrument: { kind: "checking", ref },
      paymentTarget: null,
      msg,
    })
  }

  if (SUBJECT_PAGO_TARJETA.test(subject)) {
    const cupo = labeled(text, "cupo")?.toLowerCase()
    if (cupo !== "nacional" && cupo !== "internacional")
      return { ok: false, reason: "plantilla_desconocida" }
    const internacional = cupo === "internacional"
    const monto = labeled(text, "monto") ?? ""
    const debtAmount = internacional ? parseUsd(monto) : parseClp(monto)
    if (!debtAmount) return { ok: false, reason: "sin_monto" }
    const cashAmount = internacional
      ? parseClp(labeled(text, "monto pagado") ?? "")
      : debtAmount
    if (!cashAmount) return { ok: false, reason: "sin_monto" }
    const last4 = parseCardLast4(text)
    if (!last4) return { ok: false, reason: "sin_instrumento" }
    const ref = parseMedioDePago(text)
    if (!ref) return { ok: false, reason: "sin_instrumento" }
    return emailEvent({
      date,
      txnId: parseOperacionId(text),
      tefId: null,
      kind: "internal_payment",
      source: "pago_tarjeta",
      amount: debtAmount,
      description: `Pago Tarjeta de Crédito ••••${last4}`,
      instrument: { kind: "credit_card", last4 },
      paymentTarget: internacional ? "credit_international" : "credit_national",
      cashLeg: { ref, amount: cashAmount },
      msg,
    })
  }

  if (SUBJECT_ABONOS.includes(subject))
    return { ok: false, reason: "abono_ignorado" }
  return { ok: false, reason: "asunto_desconocido" }
}
