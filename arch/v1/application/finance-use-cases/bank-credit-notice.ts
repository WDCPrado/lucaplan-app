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

// La cuenta que RECIBE. Si el aviso nombra un origen y no separa el destino, el número podría ser
// de quien envió: no se adivina.
function receivingAccount(text: string): string | null {
  const destination = destinationSection(text)
  if (destination) return parseAccountRef(destination)
  return /\borigen\b/i.test(text) ? null : parseAccountRef(text)
}

export function parseCreditNotice(
  msg: BankEmailMessage,
  bank: { key: string },
  reason: EmailSkipReason
): CreditNotice | null {
  const subject = normalizeSubject(msg.subject)
  const text = htmlToText(msg.htmlBody)
  const base = { date: parseDate(text, msg.receivedAt), receivedAt: msg.receivedAt }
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
  // Las promociones también dicen «devolución»: sin dígitos de una cuenta o tarjeta no hay aviso.
  const amount = singleAmount(text)
  const card = labeled(text, "[uú]ltimos 4 d[ií]gitos de la tarjeta")?.match(/^\d{4}$/)?.[0] ?? parseCardLast4(text)
  const account = parseAccountRef(text)
  if (!amount || (!card && !account)) return null
  const instrument: EmailInstrumentRef =
    account || bank.key === "machbank" // la tarjeta de MACH es de débito: identifica la cuenta
      ? { kind: "checking", ref: (account ?? card)! }
      : { kind: "credit_card", last4: card! }
  return {
    ...base, type, amount, instrument, knownTemplate: false,
    description: type === "reversa" ? "Reversa de un cargo" : "Devolución",
    externalId: externalId(null),
  }
}
