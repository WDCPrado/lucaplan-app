import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import {
  cleanupName,
  destinationSection,
  parseTransferDestination,
  transferField,
  transferName,
  emailEvent,
  htmlToText,
  normalizeSubject,
  originSection,
  parseAccountRef,
  parseAmount,
  parseCardLast4,
  parseClp,
  parseDate,
  parseLabeledClp,
  parseLabeledUsd,
  parseTefId,
  type ParsedEmail,
} from "./bank-email-map.ts"


export const BCH_SENDER_DIGITAL = "enviodigital@bancochile.cl"
export const BCH_SENDER_TEF = "serviciodetransferencias@bancochile.cl"

const SUBJECT_CARGO = "cargo en cuenta"
const SUBJECT_COMPRA = /^compra con tarjeta de cr[eé]dito$/
const SUBJECT_TRANSFERENCIA = "transferencia a terceros"
const SUBJECT_TRANSFERENCIA_FONDOS_PREFIX = "transferencias de fondos a "
const SUBJECT_ABONOS = [
  "aviso de transferencia de fondos",
  "notificación de abono",
]
const SUBJECT_PAGO_CONSUMO = /^comprobante pago cr[eé]dito consumo$/
const SUBJECT_PAGO_TARJETA =
  /^(?:pago de tarjeta de cr[eé]dito (nacional|internacional)|comprobante pago tarjeta(?:\s+(nacional|internacional))?)$/
const SUBJECT_PAGO_TARJETA_BODY =
  /se\s+ha\s+(?:efectuado\s+el\s+pago\s+de|realizado\s+un\s+pago\s+a)\s+la\s+tarjeta\s+de\s+cr[eé]dito/i
const PAGO_TARJETA_V2 =
  /se\s+ha\s+realizado\s+un\s+pago\s+a\s+la\s+tarjeta\s+de\s+cr[eé]dito/i


export function parseMerchant(text: string): string | null {
  const m = text.match(
    /compra(?:\s+por\s+(?:US\$|USD|\$)\s*[\d.,]+)?(?:\s+con\s+tarjeta\s+de\s+cr[eé]dito\s+[*•Xx\s]*\d{4})?\s+en\s+(.{2,60}?)(?=\s+el\s+\d|\s+con\s+(?:tu|su)\s+tarjeta|\s*[.,\n]|$)/i
  )
  return m ? cleanupName(m[1]) : null
}

export function parseChargeReason(text: string): string | null {
  const m = text.match(
    /(?:con\s+cargo\s+a\s+cuenta\s+[*•Xx\d-]+\s+en|asociado\s+a|por\s+concepto\s+de|correspondiente\s+a)\s+(.{2,60}?)(?=\s+el\s+\d|\s*[.,\n]|$)/i
  )
  return m ? cleanupName(m[1]) : null
}

function parseRecipient(text: string): string | null {
  const labeled = text.match(
    /destinatario\s*[:.]?\s*(.{2,60}?)(?=\s*[.,\n]|$)/i
  )
  if (labeled) return cleanupName(labeled[1])
  const inline = text.match(
    /transferencia[^\n]{0,80}?\s+a\s+(.{2,60}?)(?=\s+por\s+\$|\s+rut|\s*[.,\n]|$)/i
  )
  return inline ? cleanupName(inline[1]) : null
}

export function parseTransaccionId(text: string): string | null {
  const m = text.match(/transacci[oó]n\s*[:.]?\s*([A-Za-z0-9_]{6,})/i)
  return m ? m[1] : null
}

function parseLabeledDate(text: string, fallback: Date): Date {
  const m = text.match(/\bfecha\s*[:.]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})\b/i)
  return m ? parseDate(m[1], fallback) : fallback
}

function parseInstallment(text: string): string | null {
  const m = text.match(/n[°º]?\s*cuota\s*[:.]?\s*(\d{1,3})(?!\d)/i)
  return m ? m[1] : null
}


export function parseBancoChileEmail(msg: BankEmailMessage): ParsedEmail {
  const from = msg.from.trim().toLowerCase()
  if (from !== BCH_SENDER_DIGITAL && from !== BCH_SENDER_TEF)
    return { ok: false, reason: "remitente_desconocido" }

  const subject = normalizeSubject(msg.subject)
  const text = htmlToText(msg.htmlBody)
  const base = {
    date: parseDate(text, msg.receivedAt),
    tefId: null as string | null,
  }

  if (from === BCH_SENDER_DIGITAL) {
    if (subject === SUBJECT_CARGO) {
      const amount = parseClp(text)
      if (!amount) return { ok: false, reason: "sin_monto" }
      const ref = parseAccountRef(text)
      if (!ref) return { ok: false, reason: "sin_instrumento" }
      return emailEvent({
        ...base,
        kind: "expense",
        source: "cargo_cuenta",
        amount,
        description: parseChargeReason(text) ?? "Cargo en cuenta",
        instrument: { kind: "checking", ref },
        paymentTarget: null,
        msg,
      })
    }
    if (SUBJECT_COMPRA.test(subject)) {
      const amount = parseAmount(text)
      if (!amount) return { ok: false, reason: "sin_monto" }
      const last4 = parseCardLast4(text)
      if (!last4) return { ok: false, reason: "sin_instrumento" }
      return emailEvent({
        ...base,
        kind: "expense",
        source: "compra_tarjeta",
        amount,
        description: parseMerchant(text) ?? "Compra con tarjeta de crédito",
        instrument: { kind: "credit_card", last4 },
        paymentTarget: null,
        msg,
      })
    }
    if (/\bpago\b/.test(subject) && /tarjeta de cr[eé]dito/.test(subject)) {
      const amount = parseAmount(text)
      if (!amount) return { ok: false, reason: "sin_monto" }
      const last4 = parseCardLast4(text)
      return emailEvent({
        ...base,
        kind: "internal_payment",
        source: "pago_tarjeta",
        amount,
        description: "Pago de tarjeta de crédito",
        instrument: last4 ? { kind: "credit_card", last4 } : null,
        paymentTarget:
          amount.currency === "USD"
            ? "credit_international"
            : "credit_national",
        msg,
      })
    }
    if (/\bpago\b/.test(subject) && /l[ií]nea de cr[eé]dito/.test(subject)) {
      const amount = parseClp(text)
      if (!amount) return { ok: false, reason: "sin_monto" }
      const ref = parseAccountRef(text)
      return emailEvent({
        ...base,
        kind: "internal_payment",
        source: "pago_linea",
        amount,
        description: "Pago de línea de crédito",
        instrument: ref ? { kind: "checking", ref } : null,
        paymentTarget: "overdraft",
        msg,
      })
    }
    if (SUBJECT_ABONOS.includes(subject))
      return { ok: false, reason: "abono_ignorado" }
    return { ok: false, reason: "asunto_desconocido" }
  }

  if (
    subject === SUBJECT_TRANSFERENCIA ||
    subject.startsWith(SUBJECT_TRANSFERENCIA_FONDOS_PREFIX)
  ) {
    const amount = parseClp(text)
    if (!amount) return { ok: false, reason: "sin_monto" }
    const ref = parseAccountRef(originSection(text))
    if (!ref) return { ok: false, reason: "sin_instrumento" }
    const tefId = parseTefId(text)
    const isFondos = subject.startsWith(SUBJECT_TRANSFERENCIA_FONDOS_PREFIX)
    const subjectMerchant = isFondos
      ? cleanupName(
          msg.subject.trim().slice(SUBJECT_TRANSFERENCIA_FONDOS_PREFIX.length)
        )
      : null
    const destination = destinationSection(text)
    const recipient = transferName(
      subjectMerchant ??
        transferField(destination ?? "", "nombre y apellido") ??
        parseRecipient(text)
    )
    return emailEvent({
      date: base.date,
      tefId,
      kind: "expense",
      source: isFondos ? "transferencia_fondos" : "transferencia",
      destination: parseTransferDestination(destination),
      amount,
      description: recipient
        ? `Transferencia a ${recipient}`
        : "Transferencia a terceros",
      instrument: { kind: "checking", ref },
      paymentTarget: null,
      msg,
    })
  }
  if (SUBJECT_ABONOS.includes(subject))
    return { ok: false, reason: "abono_ignorado" }
  const pagoTarjeta = subject.match(SUBJECT_PAGO_TARJETA)
  if (pagoTarjeta) {
    if (!SUBJECT_PAGO_TARJETA_BODY.test(text))
      return { ok: false, reason: "plantilla_desconocida" }
    const internacional = (pagoTarjeta[1] ?? pagoTarjeta[2]) === "internacional"
    const v2 = PAGO_TARJETA_V2.test(text)
    const debtAmount = internacional
      ? parseLabeledUsd(
          text,
          /monto\s+pagado\s*[:.]?\s*((?:US\$|USD\$?)\s*[\d.,]+)/i
        )
      : parseLabeledClp(
          text,
          v2
            ? /monto\s+pagado\s*[:.]?\s*(\$\s*[\d.]+)/i
            : /\bmonto\s*[:.]?\s*(\$\s*[\d.]+)/i
        )
    if (!debtAmount) return { ok: false, reason: "sin_monto" }
    const cashAmount = internacional
      ? parseLabeledClp(
          text,
          v2
            ? /monto\s+pagado\s+pesos\s*[:.]?\s*(\$\s*[\d.]+)/i
            : /\bmonto\s*[:.]?\s*(\$\s*[\d.]+)/i
        )
      : debtAmount
    if (!cashAmount) return { ok: false, reason: "sin_monto" }
    const last4 = parseCardLast4(text)
    if (!last4) return { ok: false, reason: "sin_instrumento" }
    const ref = parseAccountRef(v2 ? text : originSection(text))
    if (!ref) return { ok: false, reason: "sin_instrumento" }
    return emailEvent({
      date: base.date,
      txnId: parseTransaccionId(text),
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
  if (SUBJECT_PAGO_CONSUMO.test(subject)) {
    const amount = parseLabeledClp(
      text,
      /monto\s+pagado\s*[:.]?\s*(\$\s*[\d.]+)/i
    )
    if (!amount) return { ok: false, reason: "sin_monto" }
    const ref = parseAccountRef(originSection(text))
    if (!ref) return { ok: false, reason: "sin_instrumento" }
    const cuota = parseInstallment(text)
    return emailEvent({
      date: parseLabeledDate(text, base.date),
      tefId: parseTefId(text),
      kind: "expense",
      source: "pago_credito_consumo",
      amount,
      description: cuota
        ? `Pago cuota ${cuota} de crédito de consumo`
        : "Pago de cuota de crédito de consumo",
      instrument: { kind: "checking", ref },
      paymentTarget: null,
      msg,
    })
  }
  return { ok: false, reason: "asunto_desconocido" }
}
