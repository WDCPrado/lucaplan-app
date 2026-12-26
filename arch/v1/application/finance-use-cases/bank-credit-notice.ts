// Lee los avisos de plata que ENTRA que el importador descarta a propósito (`abono_ignorado`) o no
// tiene en su catálogo (devoluciones y reversas). PURO y solo para CONSULTA: nada de aquí crea un
// movimiento; la regla de que un correo no registra ingresos sigue intacta (docs/bank-email-contract.md).
import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import type { Money } from "../../domain/finance/money.ts"
import {
  destinationSection,
  emailExternalId,
  htmlToText,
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

export type CreditNotice = {
  type: "ingreso" | "devolucion" | "reversa"
  amount: Money
  date: Date
  receivedAt: Date
  description: string
  instrument: EmailInstrumentRef
  externalId: string
  // false = no hay plantilla conocida: se reconoció por el asunto, un único monto y los dígitos de
  // la cuenta. Es una pista, no un dato confirmado.
  knownTemplate: boolean
}

// Con dos montos distintos no se sabe cuál es el del abono: se omite.
function singleAmount(text: string): Money | null {
  const found = text.match(/(?:US\$|USD\s*\$?|\$)\s*\d[\d.,]*/gi) ?? []
  const amounts = found.map((raw) => parseAmount(raw))
  if (!amounts.length || amounts.some((a) => a?.toString() !== amounts[0]?.toString())) return null
  return amounts[0]
}

// Única cuenta que nombra el texto; con dos distintas no se sabe cuál es.
function onlyAccount(text: string): string | null {
  const refs = [...text.matchAll(/cuenta[^\d$]{0,60}(\d[\d-]{3,})/gi)].map((m) => m[1].replace(/\D/g, ""))
  // La misma cuenta puede venir completa y también como «terminada en».
  const longest = refs.reduce((a, b) => (b.length > a.length ? b : a), "")
  return longest && refs.every((r) => longest.endsWith(r)) ? parseAccountRef(text) : null
}

// La cuenta que RECIBE. Si el aviso nombra de dónde viene la plata y no separa el destino, el número
// podría ser de quien envió: no se adivina.
const SENDER_SIDE = /\borigen\b|\bremitente\b|\bdesde (?:la |su |una )?cuenta\b/i
function receivingAccount(text: string): string | null {
  const destination = destinationSection(text)?.split(SENDER_SIDE)[0]
  if (destination) return onlyAccount(destination)
  return SENDER_SIDE.test(text) ? null : onlyAccount(text)
}

// Sin plantilla conocida se exige que el banco diga que YA ocurrió, y se descarta lo que suena a
// oferta, tope, solicitud o rechazo.
const DONE = /\b(?:recibiste una (?:devoluci[oó]n|reversa)|(?:se ha|hemos) (?:realizado|procesado|efectuado)|se (?:realiz[oó]|efectu[oó]|proces[oó]|abon[oó]|revers[oó]|anul[oó])|(?:te )?(?:abonamos|devolvimos|reembolsamos|reversamos)|(?:fue|hemos|ha sido) (?:reversad[oa]|anulad[oa]|devuelt[oa]|abonad[oa]|reembolsad[oa]))/i
const NOT_A_FACT = /\bhasta\b|%|\btope\b|promoci|beneficio|rechazad|solicit|\bpodr[aá]|\bno (?:se|fue|ha|hemos|pudimos|recibiste)\b|en proceso|pendiente/i

export function parseCreditNotice(
  msg: BankEmailMessage,
  bank: { key: string },
  reason: EmailSkipReason
): CreditNotice | null {
  const subject = normalizeSubject(msg.subject)
  const text = htmlToText(msg.htmlBody)
  const date = (bank.key === "bice" ? parseBiceDate : parseDate)(text, msg.receivedAt)
  const base = { date, receivedAt: msg.receivedAt }
  const externalId = (txnId: string | null) =>
    emailExternalId(txnId, null, msg.internetMessageId, msg.id)

  if (reason === "abono_ignorado") {
    if (bank.key === "machbank") {
      if (!/acabas de recibir una transferencia/i.test(text)) return null
      const amount = parseAmount(labeled(text, "\\bmonto") ?? "")
      if (!amount) return null
      const sender = transferName(msg.subject.trim().replace(/^recibiste una transferencia de /i, ""))
      const code = labeled(text, "c[oó]digo de confirmaci[oó]n")?.replace(/\D/g, "") ?? ""
      return {
        ...base, type: "ingreso", amount, knownTemplate: true,
        description: sender ? `Transferencia de ${sender}` : "Transferencia recibida",
        instrument: { kind: "primary_checking" },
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
  // Las promociones también dicen «devolución», a veces con los dígitos de la tarjeta.
  if (!DONE.test(text) || NOT_A_FACT.test(`${subject}\n${text}`)) return null
  const amount = singleAmount(text)
  const card = labeled(text, "[uú]ltimos 4 d[ií]gitos de la tarjeta")?.match(/^\d{4}$/)?.[0] ??
    (/tarjeta/i.test(text) ? parseCardLast4(text) : null)
  const account = onlyAccount(text)
  // Con cuenta y tarjeta a la vez no se sabe cuál recibió la plata.
  if (!amount || Boolean(card) === Boolean(account)) return null
  const instrument: EmailInstrumentRef = account
    ? { kind: "checking", ref: account }
    : bank.key === "machbank" // su tarjeta es de débito: identifica la cuenta
      ? { kind: "checking", ref: card! }
      : { kind: "credit_card", last4: card! }
  return {
    ...base, type, amount, instrument, knownTemplate: false,
    description: type === "reversa" ? "Reversa de un cargo" : "Devolución",
    externalId: externalId(null),
  }
}
