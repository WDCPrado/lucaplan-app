import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import type { Money } from "../../domain/finance/money.ts"
import {
  cleanupName,
  parseTransferDestination,
  transferName,
  emailEvent,
  htmlToText,
  labeled,
  normalizeSubject,
  parseClp,
  parseDate,
  type ParsedEmail,
} from "./bank-email-map.ts"


export const MACHBANK_SENDERS = [
  "no-reply@mail.machbank.cl",
  "contacto@mail.machbank.cl",
  "noreply@somosmach.com",
  "contacto@mail.somosmach.com",
]

const SUBJECT_TRANSFERENCIA_PREFIX = "realizaste una transferencia a "
const SUBJECT_COMPRA_PREFIX = "tu compra con machbank"
const SUBJECT_PAGO_PREFIX = "le pagaste a "
const SUBJECT_BIP_PREFIX = "recarga bip!qr con mach"
const SUBJECT_GIRO = "realizaste un giro con tarjeta"
const SUBJECT_ABONO_PREFIX = "recibiste una transferencia de "


function idDigits(raw: string | null, min: number): string | null {
  const digits = raw?.replace(/\D/g, "") ?? ""
  return digits.length >= min ? digits : null
}

function transactionCode(text: string): string | null {
  const raw = labeled(text, "c[oó]digo de transacci[oó]n (?:machbank|mach)")
  return raw?.match(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i)?.[0].toLowerCase() ?? null
}

export function machTransactionId(text: string, title: string): string | null {
  const subject = normalizeSubject(title)
  if (subject.startsWith(SUBJECT_TRANSFERENCIA_PREFIX))
    return idDigits(labeled(text, "c[oó]digo de confirmaci[oó]n"), 6)
  if (subject.startsWith(SUBJECT_BIP_PREFIX)) return transactionCode(text)
  if (/^tu compra con mach(?:bank)?\b/.test(subject))
    return /visa\s+d[eé]bito/i.test(text)
      ? idDigits(labeled(text, "identificador visa"), 6)
      : transactionCode(text)
  return null
}

function nameAfterPrefix(subject: string, prefixLength: number): string | null {
  return transferName(subject.trim().slice(prefixLength))
}


export function parseMachbankEmail(msg: BankEmailMessage): ParsedEmail {
  if (!MACHBANK_SENDERS.includes(msg.from.trim().toLowerCase()))
    return { ok: false, reason: "remitente_desconocido" }

  const subject = normalizeSubject(msg.subject)
  const text = htmlToText(msg.htmlBody)
  const date = parseDate(text, msg.receivedAt)
  const txnId = machTransactionId(text, subject)
  const mainAccountCharge = (amount: Money, description: string) =>
    emailEvent({
      date,
      txnId,
      tefId: null,
      kind: "expense",
      source: "cargo_cuenta",
      amount,
      description,
      instrument: { kind: "primary_checking" },
      paymentTarget: null,
      msg,
    })

  if (subject.startsWith(SUBJECT_TRANSFERENCIA_PREFIX)) {
    if (
      !/acabas de hacer una transferencia/i.test(text) ||
      !/cuenta principal/i.test(text)
    )
      return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(labeled(text, "monto") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    const destinatario = nameAfterPrefix(
      msg.subject,
      SUBJECT_TRANSFERENCIA_PREFIX.length
    )
    return emailEvent({
      date,
      txnId,
      tefId: null,
      kind: "expense",
      source: "transferencia",
      destination: parseTransferDestination(text.slice(0, 4000)),
      amount,
      description: destinatario
        ? `Transferencia a ${destinatario}`
        : "Transferencia a terceros",
      instrument: { kind: "primary_checking" },
      paymentTarget: null,
      msg,
    })
  }

  if (
    subject.startsWith(SUBJECT_COMPRA_PREFIX) ||
    /^tu compra con mach(?:\s|$)/.test(subject)
  ) {
    if (
      /detalle de tu compra\s+realizada con mach/i.test(text) &&
      !/\bvisa\b|[uú]ltimos 4/i.test(text)
    ) {
      const amount = parseClp(labeled(text, "\\btotal") ?? "")
      if (!amount) return { ok: false, reason: "sin_monto" }
      return mainAccountCharge(
        amount,
        cleanupName((labeled(text, "\\bcomercio") ?? "").replace(/^mensaje$/i, "")) ?? "Compra con MACH"
      )
    }
    if (!/visa\s+d[eé]bito/i.test(text))
      return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(labeled(text, "monto clp") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    const last4 = idDigits(
      labeled(text, "[uú]ltimos 4 d[ií]gitos de la tarjeta"),
      4
    )
    if (!last4) return { ok: false, reason: "sin_instrumento" }
    const comercio = cleanupName(labeled(text, "comercio") ?? "")
    return emailEvent({
      date,
      txnId,
      tefId: null,
      kind: "expense",
      source: "cargo_cuenta",
      amount,
      description: comercio ?? "Compra con tarjeta de débito",
      instrument: { kind: "checking", ref: last4.slice(-4) },
      paymentTarget: null,
      msg,
    })
  }

  if (subject.startsWith(SUBJECT_PAGO_PREFIX)) {
    const linea = text.match(/le pagaste\s+([^\n]+?)\s+a\s+\S/i)
    if (!linea) return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(linea[1])
    if (!amount) return { ok: false, reason: "sin_monto" }
    const destinatario = nameAfterPrefix(
      msg.subject,
      SUBJECT_PAGO_PREFIX.length
    )
    return emailEvent({
      date,
      txnId: null,
      tefId: null,
      kind: "expense",
      source: "transferencia",
      amount,
      description: destinatario ? `Pago a ${destinatario}` : "Pago a terceros",
      instrument: { kind: "primary_checking" },
      paymentTarget: null,
      msg,
    })
  }

  if (subject.startsWith(SUBJECT_BIP_PREFIX)) {
    if (!/detalle de tu recarga\s+realizada con mach/i.test(text))
      return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(labeled(text, "\\bmonto") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    return mainAccountCharge(amount, "Recarga bip!QR")
  }

  if (subject.startsWith(SUBJECT_GIRO)) {
    if (
      !/acabas de realizar un giro con tarjeta/i.test(text) ||
      !/cargo a tu cuenta principal/i.test(text)
    )
      return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(labeled(text, "\\bmonto") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    return mainAccountCharge(amount, "Giro en cajero")
  }

  if (subject.startsWith(SUBJECT_ABONO_PREFIX))
    return { ok: false, reason: "abono_ignorado" }
  return { ok: false, reason: "asunto_desconocido" }
}
