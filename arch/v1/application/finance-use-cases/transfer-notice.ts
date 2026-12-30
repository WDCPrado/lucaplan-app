import type { EmailStoredAccount } from "./email-connection-use-cases.ts"
import type {
  EmailBankLink,
  BankEmailMessage,
} from "../../domain/finance/email-connection.domain.ts"
import type {
  TransferNotice,
  ReaderResult,
} from "../../domain/finance/mailbox-reading.ts"
import { noticeDate } from "../../domain/finance/notice-date.ts"
import { Money } from "../../domain/finance/money.ts"
import {
  destinationBank,
  normalizeAccount,
} from "../../domain/finance/own-transfer.ts"
import {
  financialFields,
  htmlToText,
  normalizeSubject,
} from "./bank-email-map.ts"
import {
  bankByKey,
  type BankEmailRegistry,
  BANCOCHILE,
  BICE,
  MACHBANK,
} from "./bank-email-registry.ts"

export const transferIssuers = [
  {
    ...BANCOCHILE,
    subject: /^(?:aviso de transferencia de fondos|notificacion de abono)$/,
  },
  { ...MACHBANK, subject: /^recibiste una transferencia de .+/ },
  {
    ...BICE,
    subject:
      /^(?:recibiste una transferencia|aviso de transferencia(?: de fondos)?)$/,
  },
  {
    key: "bci",
    name: "BCI",
    senders: ["transferencias@bci.cl"],
    subject: /^(?:notificacion de abono|aviso de transferencia de fondos)$/,
  },
  {
    key: "falabella",
    name: "Banco Falabella",
    senders: ["notificaciones@cl.bancofalabella.com"],
    subject: /^aviso de transferencia de fondos recibida$/,
  },
  {
    key: "santander",
    name: "Santander",
    senders: ["mensajeria@santander.cl"],
    subject: /^comprobante transferencia de fondos$/,
  },
  {
    key: "tapp",
    name: "Tapp (Caja Los Andes)",
    senders: ["no.reply@losandesprepago.cl"],
    subject: /^notificacion de transferencia$/,
  },
]

export function noticeSenders(
  links: EmailBankLink[],
  external: boolean,
  registry?: BankEmailRegistry
) {
  const senders = links.flatMap(
    (link) => bankByKey(link.bankProvider, registry).senders
  )
  if (external && links.length)
    senders.push(...transferIssuers.flatMap((i) => i.senders))
  return [...new Set(senders)]
}

export function transferTarget(
  transfer: Pick<TransferNotice, "ref" | "bank" | "amount">,
  targets: { link: EmailBankLink; accounts: EmailStoredAccount[] }[],
  verified?: (bank: string, number: string) => string | null
) {
  const ref = normalizeAccount(transfer.ref)
  if (!ref) return null
  const verifiedId = verified?.(transfer.bank, ref)
  const matches = targets.flatMap(({ link, accounts }) =>
    link.bankProvider === transfer.bank &&
    link.bankId &&
    link.status === "active"
      ? accounts
          .filter(
            (a) =>
              a.accountType === "checking" &&
              a.currency === transfer.amount.currency &&
              (verified
                ? a.id === verifiedId
                : normalizeAccount(a.externalRef) === ref)
          )
          .map((account) => ({ link, account }))
      : []
  )
  return matches.length === 1 ? matches[0] : null
}

function plain(value: string) {
  return normalizeSubject(value).normalize("NFD").replace(/\p{M}/gu, "")
}

export function transferIssuer(
  message: Pick<BankEmailMessage, "from" | "subject">
) {
  const from = message.from.trim().toLowerCase()
  const subject = plain(message.subject)
  return transferIssuers.find(
    (i) => i.senders.includes(from) && i.subject.test(subject)
  )
}

const negative =
  /\b(?:rechazad[oa]|cancelad[oa]|anulad[oa]|reversad[oa]|fallid[oa]|no (?:recibiste|pudimos|(?:se |fue |ha |hemos |se ha |ha sido )?(?:pudo|podido|realiz\w*|envi\w*|proces\w*|efectu\w*|abon\w*|complet\w*|autoriz\w*|aprob\w*))|codigo de seguridad|clave dinamica|intento fallido|simulacion)\b/
const order =
  /\b(?:orden (?:de )?(?:transferencia|pago|abono)|ha instruido|ha solicitado|pendiente(?: de (?:envio|ejecucion|abono))?|programad[ao]|en proceso)\b/
const confirmed =
  /\b(?:acabas de recibir una transferencia|recibiste una transferencia|transferencia recibida|ha (?:efectuado|enviado) una transferencia|se ha realizado una transferencia|realizo una transferencia a tu cuenta|se abono|hemos abonado)\b/

export function noticeState(body: string) {
  const value = plain(body)
    .replace(
      /\b(?:nunca|jamas|no) (?:te (?:pediremos|solicitaremos)|compartas|entregues|divulgues|reveles) (?:tus? |la |el |una? )?(?:clave dinamica|codigo de seguridad)\b/g,
      ""
    )
    .replace(
      /\b(?:si|en caso (?:de )?que) (?:tu )?no (?:realizaste|efectuaste|autorizaste|reconoces|has realizado)\b/g,
      ""
    )
  if (negative.test(value)) return "rejected"
  if (order.test(value)) return "order"
  if (confirmed.test(value)) return "credit"
  return null
}

const datePattern =
  /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{1,2} (?:de )?[a-z]{3,10}\.? (?:de )?\d{4})\b/g

export function hasSplitAmount(text: string) {
  return /(?:\$|\b(?:monto(?:\s+(?:transferido|transferencia|recibido))?|clp)\s*:?)\s*\d[\d.,]*\s+(?:[.,]\s*)?\d/i.test(
    plain(text).replace(datePattern, "fecha")
  )
}

export function transferAmount(raw: string) {
  const text = plain(raw)
  if (/\b(?:usd|us\$|dolar(?:es)?)/i.test(text) || hasSplitAmount(text))
    return null
  const all = [
    ...text.matchAll(
      /\bmonto(?: (?:transferido|transferencia|recibido))?\s*:?\s*(?:clp\s*:?\s*)?\$?\s*([\d.,]+)(?=$|\s|[;:)])/g
    ),
  ]
  if (all.length !== 1) return null
  const digits = all[0][1].replace(/\.$/, "")
  if (!/^(?:[1-9]\d{0,2}(?:\.\d{3})+|[1-9]\d*)$/.test(digits)) return null
  const amount = Number(digits.replaceAll(".", ""))
  return Number.isSafeInteger(amount) && amount > 0
    ? Money.fromMinor(amount, "CLP")
    : null
}

function transferDate(text: string) {
  const dates = [...text.matchAll(datePattern)].map((m) => noticeDate(m[0]))
  if (!dates[0] || dates.some((d) => d?.getTime() !== dates[0]!.getTime()))
    return null
  return dates[0]
}

function accountDetails(text: string) {
  const sections = plain(
    text.replace(/(?:^|\n)\s*destino\s*:?\s*(?=\n)/gi, " datos de destino ")
  ).split(
    /\b(?:datos de(?:l)? (?:destino|destinatario)|cuenta de destino (?=banco))\b/
  )
  if (
    sections.length > 2 ||
    (sections.length === 2 &&
      /\b(?:(?:banco|cuenta) (?:de )?destino|cuenta destinatario|hacia la cuenta|tu cuenta\s*:\s*banco de chile\s+\d)/.test(
        sections[0]
      ))
  )
    return { issue: "sections" } as const
  const destination = sections.at(-1)!
  const refs: Array<string | null> = []
  const labels =
    /\b(cuenta (?:de )?destino|cuenta destinatario|(?:n[°ºo]\.?|numero) de cuenta|hacia la cuenta|tu cuenta\s*:\s*banco de chile)\b\s*:?\s*(?:cuenta (?:corriente|vista) )?/g
  for (const match of destination.matchAll(labels)) {
    const preceding = destination.slice(0, match.index)
    if (
      match[1].startsWith("n") &&
      sections.length === 1 &&
      !/\bbanco (?:de )?destino\b/.test(preceding)
    )
      continue
    const field = destination.slice(match.index! + match[0].length)
    const ref = field.match(
      /^(\d+(?:[.-]\d+)*)(?=$|[,;:]|\.(?=\s|$)|\s+(?![\d*•]))/
    )
    if (!ref || /^\d[\d.-]*\s+[\d*•]/.test(field))
      return { issue: "account" } as const
    refs.push(normalizeAccount(ref[1]))
  }
  if (!refs[0] || new Set(refs).size !== 1) return { issue: "account" } as const
  return { value: { destination, ref: refs[0] } }
}

export function transferAccount(text: string) {
  return accountDetails(text).value ?? null
}

function transferBanks(destination: string, ref: string) {
  const fields =
    /\b(banco (?:de )?destino|tu cuenta|del banco|banco(?=\s*:?\s*banco ))\s*:?\s*([a-z][a-z /-]{2,50}?)(?=\s+(?:cuenta|tipo|monto|rut|numero|[0-9])\b|\s+n[º°o]|\s+\d|[.,:;]|$)/g
  const names = []
  let ignoredBankText = false
  for (const match of destination.matchAll(fields)) {
    const [, label, value] = match
    const before = destination.slice(0, match.index).trimEnd()
    const after = destination.slice(match.index + match[0].length).trimStart()
    const prose =
      (label === "tu cuenta" &&
        (!match[0].includes(":") ||
          value !== "banco de chile" ||
          !/^\d/.test(after) ||
          (before && !/[\d.:;]$/.test(before)))) ||
      (label === "del banco" &&
        normalizeAccount(before.match(/(?:^|[\s:])(\d[\d.-]*)$/)?.[1] ?? "") !==
          ref)
    if (prose) {
      if (
        /^\d/.test(after) &&
        /\b(?:banco|bancochile|bci|mach(?:bank)?|bice)\b/.test(value)
      )
        names.push(null)
      ignoredBankText = true
      continue
    }
    names.push(destinationBank(value))
  }
  return { names, ignoredBankText }
}

function destinationDetails(text: string) {
  const { value: account, issue } = accountDetails(text)
  if (!account) return { issue } as const
  const { names, ignoredBankText } = transferBanks(
    account.destination,
    account.ref
  )
  if (names.some((name) => !name)) return { issue: "bank" } as const
  if (new Set(names).size > 1) return { issue: "banks" } as const
  if (!names[0]) return { issue: "bank" } as const
  return { value: { bank: names[0], ref: account.ref }, ignoredBankText }
}

export function transferDestination(text: string) {
  return destinationDetails(text).value ?? null
}

export function readTransferNotice(message: BankEmailMessage): ReaderResult {
  if (!transferIssuer(message)) return { kind: "skip" }
  const original = financialFields(htmlToText(message.htmlBody))
  const body = plain(original)
  const state = noticeState(body)
  if (state === "rejected") return { kind: "skip" }
  const destination = destinationDetails(original)
  const amount = transferAmount(original),
    date = transferDate(body)
  if (!state || !destination.value || !amount || !date) {
    const issues = []
    if (destination.issue) issues.push(destination.issue)
    if (!state) issues.push("state")
    if (!amount) issues.push("amount")
    if (!date) issues.push("date")
    return {
      kind: "review",
      reason:
        destination.issue === "banks" || destination.issue === "sections"
          ? "conflict"
          : "incomplete",
      issues,
    }
  }
  return {
    kind: "transfer",
    transfer: { ...destination.value, state, date, amount },
    ...(destination.ignoredBankText && { ignoredBankText: true }),
  }
}
