import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import type {
  EmailInstrumentRef,
  ReaderResult,
} from "../../domain/finance/mailbox-reading.ts"
import type { Money } from "../../domain/finance/money.ts"
import { noticeDate } from "../../domain/finance/notice-date.ts"
import {
  lunaEvidenceProblem,
  lunaProposal,
  transactionAmount,
  type LunaEvidence,
  type LunaInput,
  type LunaProvider,
} from "../../domain/finance/luna-email-evidence.ts"
import {
  destinationSection,
  emailEvent,
  htmlToText,
  financialFields,
  hasDiscountAmount,
  parseAccountRef,
  parseClp,
  parseUsd,
  parseCardLast4,
  labeled,
  parseTefId,
  parseTransferDestination,
} from "./bank-email-map.ts"
import {
  hasSplitAmount,
  noticeState,
  transferDestination,
  transferIssuers,
} from "./transfer-notice.ts"
import { parseOperacionId } from "./bice-email-map.ts"
import {
  parseChargeReason,
  parseMerchant,
  parseTransaccionId,
  BCH_SENDER_TEF,
} from "./bancochile-email-map.ts"
import { machTransactionId } from "./machbank-email-map.ts"
import { normalizeAccount } from "../../domain/finance/own-transfer.ts"
import { lunaEmailFragment } from "./luna-email-fragment.ts"

export type {
  LunaProvider,
  LunaInput,
  LunaProposal,
} from "../../domain/finance/luna-email-evidence.ts"

const vocabulary = new Set(
  "informamos instruido solicitado recibir envio ejecucion proceso hemos se ha enviado efectuado realizo realizado abono abonado abonada abonos recibiste recibida recibido recibidos orden ordenada programada programado pendiente instruido enviado efectuado realizo transferido transferencia transferencias transferiste traspaso realizaste enviaste hicimos enviamos cargo cargado cuenta corriente vista origen destino destinatario principal tarjeta credito debito compra compraste comprado pago pagado pagaste pagada monto total pesos dolares clp usd nacional internacional linea consumo giro recarga comision saldo cupo disponible rechazada rechazado fallida fallido anulada anulado fecha operacion transaccion comprobante confirmacion numero monto realizado realizada efectivo con a de desde hacia en tu su por fondos ultimos digitos visa medio banco mach machbank bice chile santander falabella bci tapp".split(
    " "
  )
)
const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
const words = (value: string) =>
  normalize(value)
    .match(/[a-z]+/g)
    ?.filter((word) => vocabulary.has(word))
    .slice(0, 160) ?? []
type LocalEvidence = LunaEvidence & {
  line?: number
  amount?: Money
  date?: Date
  ref?: string
}

function evidenceAmount(raw: string): Money | null {
  if (/^(?:USD\$?|US\$)/i.test(raw)) {
    if (
      !/^(?:USD\$?|US\$)\s*(?:\d+|\d{1,3}(?:[.,]\d{3})+)(?:[.,]\d{2})?$/i.test(
        raw
      )
    )
      return null
    return parseUsd(raw)
  }
  const clp = raw.replace(/^CLP\$?\s*/i, "$")
  return /^\$\s*(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(clp) ? parseClp(clp) : null
}

function validAmount(amount: Money | null): amount is Money {
  return (
    !!amount &&
    amount.minor > BigInt(0) &&
    amount.minor <= BigInt(999_999_999_999)
  )
}

function prepare(
  message: BankEmailMessage,
  bank: string,
  includeContext: boolean
) {
  if (
    !transferIssuers.some((issuer) => issuer.key === bank) ||
    message.htmlBody.length > 160_000 ||
    message.subject.length > 1000 ||
    !Number.isFinite(message.receivedAt.getTime())
  )
    return null
  const text = htmlToText(message.htmlBody)
  const financialText = financialFields(text)
  const destination = transferDestination(financialText)
  const state = noticeState(financialText)
  const fieldText = financialText.replace(
    /\s+(?=(?:datos de (?:origen|destino|destinatario|transacci[oó]n)|cuenta (?:de )?(?:origen|destino)|cuenta destinatario|banco (?:de )?(?:origen|destino)|titular de la cuenta de origen|nombre destinatario|rut destinatario|comisi[oó]n|monto(?: transferido| transferencia| pagado(?: pesos)?)?|fecha(?: de pago)?|(?:n[°ºo]\.?|n[uú]mero) de (?:cuenta|operaci[oó]n|comprobante)|tipo de cuenta|tu cuenta\s*:)(?:\s|:))/gi,
    "\n"
  )
  const evidence: LocalEvidence[] = []
  let lineIndex: number | undefined
  let invalidDate = false
  let invalidAmount = false
  const add = (entry: Omit<LocalEvidence, "id">) =>
    evidence.push({ ...entry, line: lineIndex, id: `e${evidence.length}` })
  if (destination)
    add({
      kind: "account",
      scope: "destination",
      words: ["cuenta", "destino"],
      currency: null,
      ref: destination.ref,
    })
  let scope: LunaEvidence["scope"] = "general"
  let previous = ""
  for (const [index, line] of fieldText.split("\n").entries()) {
    lineIndex = index
    const normalized = normalize(line)
    if (
      /^(?:(?:datos|cuenta)(?: de(?:l)?)? )?(?:destino|destinatario)\b/.test(
        normalized
      )
    )
      scope = "destination"
    else if (/^(?:(?:datos|cuenta)(?: de(?:l)?)? )?origen\b/.test(normalized))
      scope = "origin"
    else if (/(?:a|en)\s+(?:tu|su)\s+cuenta\b/.test(normalized))
      scope = "destination"
    const context = words(line)
    const labelContext = context.length ? context : words(previous)
    const values = Array.from(
      line.matchAll(/(?:US\$|USD\$?|CLP\$?|\$)\s*\d[\d.,]*/gi),
      (match) => evidenceAmount(match[0].replace(/[.,]$/, ""))
    )
    const unsupported = /\b(?:EUR|GBP|UF|UTM|ARS|BRL|PEN)\b|[€£]/i.test(line)
    if (
      values.length &&
      (unsupported || values.some((amount) => !validAmount(amount)))
    ) {
      if (transactionAmount({ kind: "amount", words: labelContext }))
        invalidAmount = true
    } else {
      for (const amount of values)
        if (amount)
          add({
            kind: "amount",
            scope,
            words: labelContext,
            currency: amount.currency,
            amount,
          })
    }
    if (/^\s*\d[\d.,]*\s*$/.test(line) && /monto|total/i.test(previous)) {
      const currency = /USD|US\$|d[oó]lares/i.test(previous)
        ? "USD"
        : /CLP|pesos|\$/i.test(previous) ||
            (bank === "bci" && /monto transferido/i.test(previous))
          ? "CLP"
          : null
      const amount = currency
        ? evidenceAmount(`${currency === "USD" ? "USD " : "$"}${line.trim()}`)
        : null
      if (currency && !validAmount(amount)) invalidAmount = true
      if (validAmount(amount))
        add({
          kind: "amount",
          scope,
          words: words(previous),
          currency: amount.currency,
          amount,
        })
    }
    const bciAmount =
      bank === "bci" &&
      line.match(/monto transferido\s*[:.]?\s*(\d{1,3}(?:\.\d{3})+|\d+)\s*$/i)
    if (bciAmount) {
      const amount = evidenceAmount(`$${bciAmount[1]}`)
      if (!validAmount(amount)) invalidAmount = true
      else
        add({
          kind: "amount",
          scope,
          words: labelContext,
          currency: "CLP",
          amount,
        })
    }
    for (const match of line.matchAll(
      /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{1,2}\s+(?:de\s+)?[a-záéíóú]+\.?\s+(?:de\s+)?\d{4})\b/gi
    )) {
      const date = noticeDate(match[0])
      if (!date) invalidDate = true
      if (date)
        add({ kind: "date", scope, words: labelContext, currency: null, date })
    }
    const labeled = `${previous}\n${line}`
    const accountLine = line.replace(
      /cuenta\s+(?:de\s+)?(?:origen|destino)/i,
      "cuenta"
    )
    const ref = /cuenta|medio de pago/i.test(line)
      ? parseAccountRef(accountLine)
      : /cuenta/i.test(previous) && /^[\d .*-]+$/.test(line)
        ? parseAccountRef(labeled)
        : null
    if (ref && destination && scope === "destination") {
      const target = evidence[0]
      if (target.ref === normalizeAccount(ref) && target.line === undefined)
        target.line = index
    }
    if (ref && !(destination && scope === "destination"))
      add({ kind: "account", scope, words: labelContext, currency: null, ref })
    const card = /tarjeta|terminad|[*•Xx]{2}/i.test(line)
      ? parseCardLast4(line)
      : /tarjeta/i.test(previous) && /^[\d *•Xx]+$/.test(line)
        ? parseCardLast4(labeled)
        : null
    if (card && !/cuenta/i.test(line))
      add({
        kind: "card",
        scope,
        words: labelContext,
        currency: null,
        ref: card,
      })
    if (/cuenta principal/i.test(line) && bank === "machbank")
      add({
        kind: "primary",
        scope: /cargo|origen|desde/i.test(line) ? "origin" : scope,
        words: labelContext,
        currency: null,
      })
    previous = line
    if (evidence.length > 100) return null
  }
  const amounts = evidence.filter(transactionAmount)
  const currencies = new Set(amounts.map((entry) => entry.currency))
  const input: LunaInput = {
    bank,
    noticeState: state === "rejected" ? "conflict" : state,
    ambiguous:
      invalidDate ||
      invalidAmount ||
      hasDiscountAmount(financialText) ||
      new Set(
        evidence
          .filter((entry) => entry.kind === "date")
          .map((entry) => entry.date?.getTime())
      ).size > 1 ||
      new Set(
        amounts.map((entry) => `${entry.currency}:${entry.amount?.minor}`)
      ).size > currencies.size,
    recipientBank: destination?.bank ?? null,
    words: words(`${message.subject}\n${financialText}`),
    evidence: evidence.map(({ id, kind, scope, words, currency }) => ({
      id,
      kind,
      scope,
      words,
      currency,
    })),
  }
  if (includeContext && !invalidAmount) {
    const fragment = lunaEmailFragment(fieldText, evidence, vocabulary)
    if (fragment) input.fragment = fragment
  }
  return {
    input,
    evidence,
    text: financialText,
    original: text,
    destination,
  }
}

export function noticeEvidence(message: BankEmailMessage, senderBank: string) {
  const prepared = prepare(message, senderBank, true)
  if (!prepared || hasSplitAmount(prepared.text)) return null
  return prepared.input
}

const descriptions = {
  cargo_cuenta: "Cargo en cuenta",
  compra_tarjeta: "Compra con tarjeta",
  transferencia: "Transferencia a terceros",
  transferencia_fondos: "Transferencia de fondos",
  pago_tarjeta: "Pago de tarjeta de crédito",
  pago_linea: "Pago de línea de crédito",
  pago_credito_consumo: "Pago de crédito de consumo",
}

export async function readLunaEmail(
  provider: LunaProvider,
  message: BankEmailMessage,
  senderBank: string,
  guard?: () => Promise<void>,
  includeContext = false
): Promise<ReaderResult> {
  const prepared = prepare(message, senderBank, includeContext)
  if (!prepared) return { kind: "review", reason: "incomplete" }
  if (hasSplitAmount(prepared.text))
    return { kind: "review", reason: "incomplete", issues: ["amount"] }
  const proposal = lunaProposal(await provider.read(prepared.input, guard))
  if (!proposal) return { kind: "review", reason: "unavailable" }
  if (proposal.kind === "skip") return { kind: "skip" }
  if (proposal.kind === "conflict" || proposal.kind === "incomplete")
    return { kind: "review", reason: proposal.kind }
  const problem = lunaEvidenceProblem(prepared.input, proposal, prepared.text)
  if (problem) return { kind: "review", reason: problem }
  const find = (id: string | null) =>
    prepared.evidence.find((entry) => entry.id === id)
  const amount = find(proposal.amount)?.amount
  const date = find(proposal.date)?.date
  const selected = find(proposal.instrument)
  if (!amount || !date || !selected)
    return { kind: "review", reason: "incomplete" }
  if (proposal.kind === "credit" || proposal.kind === "order") {
    if (
      !selected.ref ||
      normalizeAccount(selected.ref) !== prepared.destination?.ref
    )
      return { kind: "review", reason: "incomplete" }
    const bank = prepared.input.recipientBank
    if (!bank) return { kind: "review", reason: "incomplete" }
    return {
      kind: "transfer",
      transfer: {
        bank,
        ref: selected.ref,
        amount,
        date,
        state: proposal.kind === "credit" ? "credit" : "order",
      },
    }
  }
  if (!proposal.source) return { kind: "review", reason: "incomplete" }
  const instrument: EmailInstrumentRef | null =
    selected.kind === "primary"
      ? { kind: "primary_checking" }
      : selected.ref
        ? selected.kind === "card"
          ? { kind: "credit_card", last4: selected.ref }
          : { kind: "checking", ref: selected.ref }
        : null
  const cashRef = find(proposal.cashAccount)?.ref
  const cashAmount = find(proposal.cashAmount)?.amount
  const { text } = prepared
  const chile = senderBank === "bancochile"
  const transfer =
    proposal.source === "transferencia" ||
    proposal.source === "transferencia_fondos"
  const txnId =
    senderBank === "bice"
      ? parseOperacionId(prepared.original)
      : senderBank === "machbank"
        ? machTransactionId(prepared.original, message.subject)
        : chile &&
            proposal.source === "pago_tarjeta" &&
            message.from.trim().toLowerCase() === BCH_SENDER_TEF
          ? parseTransaccionId(prepared.original)
          : null
  const tefId =
    chile && (transfer || proposal.source === "pago_credito_consumo")
      ? parseTefId(prepared.original)
      : null
  const merchant =
    proposal.source === "cargo_cuenta"
      ? chile
        ? parseChargeReason(text)
        : labeled(text, "comercio")?.slice(0, 60)
      : proposal.source === "compra_tarjeta"
        ? parseMerchant(text)
        : null
  const result = emailEvent({
    kind: proposal.kind,
    source: proposal.source,
    amount,
    date,
    description: merchant || descriptions[proposal.source],
    instrument,
    paymentTarget: proposal.paymentTarget,
    cashLeg:
      cashRef && cashAmount ? { ref: cashRef, amount: cashAmount } : null,
    destination: transfer
      ? parseTransferDestination(
          senderBank === "machbank"
            ? text.slice(0, 4000)
            : destinationSection(text)
        )
      : undefined,
    tefId,
    txnId,
    msg: message,
  })
  return result.ok
    ? { kind: "event", event: result.event }
    : { kind: "review", reason: "incomplete" }
}
