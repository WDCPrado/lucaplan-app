import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import type { Money } from "../../domain/finance/money.ts"
import {
  destinationSection,
  emailExternalId,
  htmlToText,
  financialFields,
  labeled,
  normalizeSubject,
  parseAccountRef,
  parseAmount,
  parseCardLast4,
  parseDate,
  transferName,
  type EmailInstrumentRef,
  type EmailSkipReason,
} from "./bank-email-map.ts"
import { parseBiceDate } from "./bice-email-map.ts"
import { noticeState, transferDestination, transferAccount, transferAmount } from "./transfer-notice.ts"

export type CreditNotice = {
  type: "ingreso" | "devolucion" | "reversa"
  amount: Money
  date: Date
  receivedAt: Date
  description: string
  instrument: EmailInstrumentRef
  externalId: string
  knownTemplate: boolean
}

function singleAmount(text: string): Money | null {
  const found = text.match(/(?:US\$|USD\s*\$?|\$)\s*\d[\d.,]*/gi) ?? []
  const amounts = found.map((raw) => parseAmount(raw))
  if (!amounts.length || amounts.some((a) => a?.toString() !== amounts[0]?.toString())) return null
  return amounts[0]
}

function onlyAccount(text: string): string | null {
  const refs = [...text.matchAll(/cuenta[^\d$]{0,60}(\d[\d-]{3,})/gi)].map((m) => m[1].replace(/\D/g, ""))
  const longest = refs.reduce((a, b) => (b.length > a.length ? b : a), "")
  return longest && refs.every((r) => longest.endsWith(r)) ? parseAccountRef(text) : null
}

const SENDER_SIDE = /\borigen\b|\bremitente\b|\bdesde (?:la |su |una )?cuenta\b/i
function receivingAccount(text: string): string | null {
  const destination = destinationSection(text)?.split(SENDER_SIDE)[0]
  if (destination) return onlyAccount(destination)
  return SENDER_SIDE.test(text) ? null : onlyAccount(text)
}

const DONE = /\b(?:recibiste una (?:devoluci[oó]n|reversa)|(?:se ha|hemos) (?:realizado|procesado|efectuado)|se (?:realiz[oó]|efectu[oó]|proces[oó]|abon[oó]|revers[oó]|anul[oó])|(?:te )?(?:abonamos|devolvimos|reembolsamos|reversamos)|(?:fue|hemos|ha sido) (?:reversad[oa]|anulad[oa]|devuelt[oa]|abonad[oa]|reembolsad[oa]))/i
const NOT_A_FACT = /\bhasta\b|%|\btope\b|promoci|beneficio|rechazad|solicit|\bpodr[aá]|\bno (?:se|fue|ha|hemos|pudimos|recibiste)\b|en proceso|pendiente/i

export function parseCreditNotice(
  msg: BankEmailMessage,
  bank: { key: string },
  reason: EmailSkipReason
): CreditNotice | null {
  const subject = normalizeSubject(msg.subject)
  const text = financialFields(htmlToText(msg.htmlBody))
  const date = (bank.key === "bice" ? parseBiceDate : parseDate)(text, msg.receivedAt)
  const base = { date, receivedAt: msg.receivedAt }
  const externalId = (txnId: string | null) =>
    emailExternalId(txnId, null, msg.internetMessageId, msg.id)

  if (reason === "abono_ignorado") {
    const state = noticeState(text)
    if (state === "order" || state === "rejected" || transferDestination(text)) return null
    if (/\bbanco\b|\btu cuenta\s*:?\s*mach/i.test(text)) return null
    if (bank.key === "machbank") {
      if (!/acabas de recibir una transferencia/i.test(text)) return null
      const ref = transferAccount(text)?.ref
      const amount = transferAmount(text)
      if (!amount || !ref || singleAmount(text)?.toString() !== amount.toString()) return null
      const sender = transferName(msg.subject.trim().replace(/^recibiste una transferencia de /i, ""))
      const code = labeled(text, "c[oó]digo de confirmaci[oó]n")?.replace(/\D/g, "") ?? ""
      return {
        ...base, type: "ingreso", amount, knownTemplate: true,
        description: sender ? `Transferencia de ${sender}` : "Transferencia recibida",
        instrument: { kind: "checking", ref },
        externalId: externalId(code.length >= 6 ? code : null),
      }
    }
    const amount = singleAmount(text)
    const ref = receivingAccount(text)
    if (!amount || !ref) return null
    return {
      ...base, type: "ingreso", amount, knownTemplate: true,
      description: "Abono recibido", instrument: { kind: "checking", ref }, externalId: externalId(null),
    }
  }

  if (reason !== "asunto_desconocido") return null
  const type = /\b(?:reversa|reverso|anulaci[oó]n)\b/.test(subject)
    ? "reversa"
    : /\b(?:devoluci[oó]n|reembolso)\b/.test(subject) ? "devolucion" : null
  if (!type) return null
  if (!DONE.test(text) || NOT_A_FACT.test(`${subject}\n${text}`)) return null
  const amount = singleAmount(text)
  const card = labeled(text, "[uú]ltimos 4 d[ií]gitos de la tarjeta")?.match(/^\d{4}$/)?.[0] ??
    (/tarjeta/i.test(text) ? parseCardLast4(text) : null)
  const account = onlyAccount(text)
  if (!amount || Boolean(card) === Boolean(account)) return null
  const instrument: EmailInstrumentRef = account
    ? { kind: "checking", ref: account }
    : bank.key === "machbank"
      ? { kind: "checking", ref: card! }
      : { kind: "credit_card", last4: card! }
  return {
    ...base, type, amount, instrument, knownTemplate: false,
    description: type === "reversa" ? "Reversa de un cargo" : "Devolución",
    externalId: externalId(null),
  }
}
