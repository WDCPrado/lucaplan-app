import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import { todayKey } from "../../../shared/today.ts"
import {
  destinationBank,
  normalizeAccount,
  normalizeRut,
} from "../../domain/finance/own-transfer.ts"
import type { EmailEvent, EmailEventKind, EmailEventSource, EmailInstrumentRef } from "../../domain/finance/mailbox-reading.ts"
export type { EmailEvent, EmailEventKind, EmailEventSource, EmailInstrumentRef } from "../../domain/finance/mailbox-reading.ts"

export type EmailSkipReason =
  | "remitente_desconocido"
  | "asunto_desconocido"
  | "sin_monto"
  | "sin_instrumento"
  | "plantilla_desconocida"
  | "abono_ignorado"

export type ParsedEmail =
  | { ok: true; event: EmailEvent }
  | { ok: false; reason: EmailSkipReason }


const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Ntilde: "Ñ",
  uuml: "ü",
  deg: "°",
  ordm: "º",
  middot: "·",
}

function codePoint(value: number): string {
  return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
    ? String.fromCodePoint(value) : "�"
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n) => codePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      codePoint(parseInt(n, 16))
    )
    .replace(/&([a-zA-Z]+);/g, (m, name) => NAMED_ENTITIES[name] ?? m)
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(style|script)[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\/(p|div|tr|td|th|li|h[1-6]|table)\s*>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim()
}

export function messageIdentity(message: Pick<BankEmailMessage, "id" | "internetMessageId">) {
  return message.internetMessageId || message.id
}

export function groupMailCopies<T>(items: T[], message: (item: T) => BankEmailMessage) {
  const unique = new Map<string, { item: T; conflict: boolean }>()
  for (const item of items) {
    const current = message(item)
    const key = messageIdentity(current)
    const group = unique.get(key)
    if (!group) {
      unique.set(key, { item, conflict: false })
      continue
    }
    const previous = message(group.item)
    if (
      previous.from !== current.from ||
      previous.subject !== current.subject ||
      previous.htmlBody !== current.htmlBody
    )
      group.conflict = true
  }
  return [...unique.values()]
}

export function financialFields(text: string): string {
  return text.split(/\b(?:detalle\s+del\s+mensaje|mensajes?|comentarios?|observaci[oó]n(?:es)?|dedicatorias?|glosas?|nota\s+del\s+remitente|concepto\s+del\s+remitente)\b/i, 1)[0]
}

export function hasDiscountAmount(text: string) {
  return /\bdescuentos?\b[^\d$\n]{0,32}\s*(?:(?:US|CLP)?\$|USD|CLP)\s*\d|(?:\$|USD|CLP)\s*\d[\d.,]*\s+(?:de\s+)?descuentos?\b/i.test(text)
}

export function normalizeSubject(subject: string): string {
  return subject.replace(/\s+/g, " ").trim().toLowerCase()
}

export function isCheckingInstrument(
  instrument: EmailInstrumentRef | null
): boolean {
  return (
    instrument?.kind === "checking" || instrument?.kind === "primary_checking"
  )
}


export function labeled(text: string, label: string): string | null {
  const m = text.match(new RegExp(`${label}[\\s:|*-]*([^\\n]+)`, "i"))
  return m ? m[1].trim() : null
}

export function transferField(text: string, label: string): string | null {
  const match = text.match(
    new RegExp(
      `(?:^|[\\n|])[ \\t]*(?:${label})[ \\t]*[:.]?[\\s|]*([^\\n|]{1,160})`,
      "i"
    )
  )
  return match?.[1].trim().replace(/^\*\*([^*]+)\*\*$/, "$1").trim() || null
}

export function destinationSection(text: string): string | null {
  const match = text.match(
    /(?:^|[\n|])[ \t]*(?:datos de(?:l)? |cuenta de )?(?:destino|destinatario)\b[\s\S]{0,2000}/i
  )
  return match?.[0] ?? null
}

export function parseTransferDestination(
  text: string | null
): EmailEvent["destination"] {
  if (!text) return undefined
  const bankKey = destinationBank(
    transferField(text, "banco(?: destino)?") ?? ""
  )
  const accountNumber = normalizeAccount(
    transferField(
      text,
      "cuenta destino|(?:n[°ºo]\\.?|n[uú]mero)\\s+de\\s+cuenta"
    ) ?? ""
  )
  if (!bankKey || !accountNumber) return undefined
  return {
    bankKey,
    accountNumber,
    rut: normalizeRut(transferField(text, "rut") ?? ""),
  }
}

export function transferName(raw: string | null): string | null {
  if (!raw) return null
  const name = raw.split(/[\n|]/, 1)[0]
  if (/@|\brut\b|\bcuenta\b/i.test(name) || name.replace(/\D/g, "").length >= 5)
    return null
  return cleanupName(name)
}

export function parseClp(text: string): Money | null {
  const m = text.match(/(?<![A-Z])\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?!\d)/)
  if (!m) return null
  const pesos = parseInt(m[1].replace(/\./g, ""), 10)
  return Number.isFinite(pesos) && pesos > 0
    ? Money.fromMinor(pesos, "CLP")
    : null
}

export function parseUsd(text: string): Money | null {
  const m = text.match(/(?:US\$|USD\$?)\s*(\d[\d.,]*)/i)
  if (!m) return null
  const raw = m[1]
  const sep = Math.max(raw.lastIndexOf(","), raw.lastIndexOf("."))
  let intDigits = raw
  let frac = "00"
  if (sep !== -1) {
    const tail = raw.slice(sep + 1)
    if (tail.length === 2) {
      intDigits = raw.slice(0, sep)
      frac = tail
    } else if (tail.length !== 3) {
      return null
    }
  }
  const digits = intDigits.replace(/[.,]/g, "")
  if (!/^\d+$/.test(digits)) return null
  const cents = parseInt(digits + frac, 10)
  return Number.isFinite(cents) && cents > 0
    ? Money.fromMinor(cents, "USD")
    : null
}

export function parseAmount(text: string): Money | null {
  return parseUsd(text) ?? parseClp(text)
}

export function parseLabeledClp(text: string, label: RegExp): Money | null {
  const m = text.match(label)
  return m ? parseClp(m[1]) : null
}

export function parseLabeledUsd(text: string, label: RegExp): Money | null {
  const m = text.match(label)
  return m ? parseUsd(m[1]) : null
}

export function parseCardLast4(text: string): string | null {
  const m =
    text.match(/terminad[ao]\s+en\s+[*•Xx\s]*(\d{4})(?!\d)/i) ??
    text.match(/[*•Xx]{2,}\s*(\d{4})(?!\d)/) ??
    text.match(/tarjeta(?:\s+de\s+cr[eé]dito)?[^\d\n]{0,40}(\d{4})(?!\d)/i)
  return m ? m[1] : null
}

export function parseAccountRef(text: string): string | null {
  const labeledAccount = transferField(
    text,
    "(?:n[°ºo]\\.?|n[uú]mero)\\s+de\\s+cuenta"
  )
  if (labeledAccount && /^\d[\d .-]{3,}$/.test(labeledAccount))
    return labeledAccount.replace(/\D/g, "")
  const last4 = text.match(
    /cuenta[^\d\n]{0,60}terminad[ao]\s+en\s+[*•Xx\s]*(\d{4})(?!\d)/i
  )
  if (last4) return last4[1]
  const masked = text.match(/cuenta[^\d\n]{0,40}[*•Xx]{2,}\s*(\d{4})(?!\d)/i)
  if (masked) return masked[1]
  const full = text.match(
    /cuenta(?:\s+corriente|\s+vista)?\s*(?:n[°º]?|nro\.?|n[uú]mero)?\s*[:.]?\s*(\d[\d-]{3,})/i
  )
  if (full) return full[1].replace(/\D/g, "")
  return null
}

export function parseTefId(text: string): string | null {
  const m = text.match(
    /(?:n[°º]?\s*(?:de\s*)?(?:operaci[oó]n|transacci[oó]n|comprobante)|id\s*(?:tef|de\s*)?(?:operaci[oó]n|transacci[oó]n)?)\s*[:#]?\s*(\d{5,})/i
  )
  return m ? m[1] : null
}

export function cleanupName(raw: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim()
  return name.length >= 2 ? name : null
}

export function originSection(text: string): string {
  const destination = destinationSection(text)
  const source = destination ? text.slice(0, text.indexOf(destination)) : text
  const m = source.match(
    /(?:datos de |cuenta de )?origen([\s\S]*?)(?=(?:datos de |cuenta de )?destino|$)/i
  )
  return m ? m[1] : source
}

export function parseDate(text: string, receivedAt: Date): Date {
  const m = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/)
  if (m) {
    const [, d, mo, y] = m
    const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)))
    if (!Number.isNaN(date.getTime())) return date
  }
  return dayOf(receivedAt)
}

export function dayOf(instant: Date): Date {
  return new Date(`${todayKey(instant)}T00:00:00.000Z`)
}

export function emailExternalId(
  txnId: string | null,
  tefId: string | null,
  internetMessageId: string | null,
  graphId: string
): string {
  if (txnId) return `email:txn:${txnId}`
  if (tefId) return `email:tef:${tefId}`
  if (internetMessageId) return `email:mid:${internetMessageId}`
  return `email:gid:${graphId}`
}

export function emailEvent(input: {
  kind: EmailEventKind
  source: EmailEventSource
  amount: Money
  date: Date
  description: string
  instrument: EmailInstrumentRef | null
  destination?: EmailEvent["destination"]
  paymentTarget: EmailEvent["paymentTarget"]
  cashLeg?: { ref: string; amount: Money } | null
  txnId?: string | null
  tefId: string | null
  msg: BankEmailMessage
}): ParsedEmail {
  return {
    ok: true,
    event: {
      kind: input.kind,
      source: input.source,
      amount: input.amount,
      date: input.date,
      receivedAt: input.msg.receivedAt,
      description: input.description,
      instrument: input.instrument,
      ...(input.destination ? { destination: input.destination } : {}),
      paymentTarget: input.paymentTarget,
      cashLeg: input.cashLeg ?? null,
      tefId: input.tefId,
      externalId: emailExternalId(
        input.txnId ?? null,
        input.tefId,
        input.msg.internetMessageId,
        input.msg.id
      ),
    },
  }
}

export function isSupportedCurrency(c: string): c is CurrencyCode {
  return c === "CLP" || c === "USD"
}
