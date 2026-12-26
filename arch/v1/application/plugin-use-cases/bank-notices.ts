// Avisos bancarios del correo de la persona autenticada, reducidos a datos financieros (WDC-259).
// SOLO LECTURA: es evidencia de lo que avisó el banco, no el registro contable. Nada de aquí crea
// movimientos, mueve saldos ni avanza el cursor del buzón.
//
// Qué buzón se lee lo deciden los vínculos ACTIVOS de esa persona en la base, nunca un argumento. El
// texto del correo es un dato ajeno: sale normalizado y acotado, y lo que no se puede asignar a UNA
// cuenta solo se cuenta.
import {
  EmailReauthRequiredError,
  type BankEmailMessage,
  type BankMailProvider,
  type EmailBankLinkRepository,
} from "../../domain/finance/email-connection.domain.ts"
import { compareInstrument } from "../../domain/finance/email-source.ts"
import type { Transaction, TransactionRepository } from "../../domain/finance/finance.domain.ts"
import type { Money } from "../../domain/finance/money.ts"
import { todayKey } from "../../../shared/today.ts"
import {
  bankByKey,
  BANK_EMAIL_REGISTRY,
  routeEmail,
  type BankEmailRegistry,
} from "../finance-use-cases/bank-email-registry.ts"
import type { EmailInstrumentRef } from "../finance-use-cases/bank-email-map.ts"
import { parseCreditNotice } from "../finance-use-cases/bank-credit-notice.ts"
import {
  assertReading,
  type EmailSetupStore,
  type EmailStoredAccount,
} from "../finance-use-cases/email-connection-use-cases.ts"
import { identity, sourceForEvent, sourceInstruments } from "../finance-use-cases/email-source.ts"
import { PluginRejection } from "./plugin-tools.ts"
import {
  BANK_NOTICE_HISTORY_DAYS,
  BANK_NOTICE_SPAN_DAYS,
  type BankNoticeStatus,
  type BankNoticeType,
} from "../../domain/plugin/bank-notice.domain.ts"

const DAY = 86_400_000
const LATE_DAYS = 3 // un aviso puede llegar días después del movimiento; también la cartola

export type BankNoticesDeps = {
  links: Pick<EmailBankLinkRepository, "listByUser">
  mail: Pick<BankMailProvider, "listMessagesSince">
  store: Pick<EmailSetupStore, "listInstruments">
  transactions: Pick<TransactionRepository, "listByUserPeriod">
  isPaused?: (userId: string) => Promise<boolean>
  // Identificador opaco: no revela la identidad del correo ni sirve en otra cuenta.
  opaque(input: string): string
  registry?: BankEmailRegistry
}

export type BankNoticesInput = {
  from: string
  to: string
  accountId?: string
  type?: BankNoticeType
  status?: BankNoticeStatus
  offset: number
  limit: number
}

type Notice = {
  type: BankNoticeType
  amount: Money
  date: Date
  receivedAt: Date
  description: string
  instrument: EmailInstrumentRef | null
  cashLeg: { ref: string; amount: Money } | null
  externalId: string
  knownTemplate: boolean
}

const TYPE_OF_SOURCE = {
  cargo_cuenta: "compra",
  compra_tarjeta: "compra",
  transferencia: "transferencia",
  transferencia_fondos: "transferencia",
  pago_tarjeta: "pago",
  pago_linea: "pago",
  pago_credito_consumo: "pago",
} as const

const dayOf = (date: Date) => date.toISOString().slice(0, 10)
const addDays = (day: string, n: number) => dayOf(new Date(Date.parse(day) + n * DAY))

function assertRange({ from, to }: BankNoticesInput, today: string) {
  if (from > to) throw new PluginRejection("«from» no puede ser posterior a «to»")
  if (to > today) throw new PluginRejection("«to» no puede ser una fecha futura")
  if (from < addDays(today, -BANK_NOTICE_HISTORY_DAYS))
    throw new PluginRejection(`Solo se pueden consultar los últimos ${BANK_NOTICE_HISTORY_DAYS} días`)
  if (to >= addDays(from, BANK_NOTICE_SPAN_DAYS))
    throw new PluginRejection(`El rango admite hasta ${BANK_NOTICE_SPAN_DAYS} días; divide la consulta`)
}

// El nombre del comercio o de la contraparte lo escribe un tercero: sin enlaces, correos, números
// largos (cuentas, RUT, códigos) ni símbolos de marcado, y corto.
export function safeText(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/https?:\S+|www\.\S+|\S+@\S+/gi, " ")
    .replace(/\d(?:[\d.\s-]*\d){3,}(?:-?[kK]\b)?/g, " ")
    .replace(/[^\p{L}\p{N} .,&'*•!/()+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
}

function readNotice(msg: BankEmailMessage, registry: BankEmailRegistry): Notice | null {
  const bank = routeEmail(msg, registry)
  if (!bank) return null
  const parsed = bank.parse(msg)
  if (!parsed.ok) {
    const credit = parseCreditNotice(msg, bank, parsed.reason)
    return credit && { ...credit, cashLeg: null }
  }
  const e = parsed.event
  return {
    type: TYPE_OF_SOURCE[e.source],
    amount: e.amount, date: e.date, receivedAt: e.receivedAt, description: e.description,
    instrument: e.instrument, cashLeg: e.cashLeg, externalId: e.externalId, knownTemplate: true,
  }
}

// La única cuenta conectada que corresponde al aviso; null si no hay ninguna o hay más de una.
function accountFor(ref: EmailInstrumentRef, accounts: EmailStoredAccount[]) {
  const matches = accounts.filter((a) => {
    if (ref.kind === "primary_checking") return a.accountType === "checking"
    if (ref.kind === "credit_card") return a.accountType === "credit_card" && a.cardLast4 === ref.last4
    return a.accountType === "checking" &&
      compareInstrument(identity(ref), { kind: "checking", ref: a.externalRef }) !== "different"
  })
  return matches.length === 1 ? matches[0] : null
}

// Qué hay en Luca Plan para ese aviso. Solo la identidad exacta dice «importado»; un movimiento
// parecido es una pista que la persona confirma.
function ledgerOf(
  notice: Notice,
  accountId: string,
  txs: Transaction[]
): { status: BankNoticeStatus; movementIds: string[] } {
  const ids = [notice.externalId, `${notice.externalId}:card`]
  const own = txs.filter((t) => t.accountId === accountId)
  const exact = own.filter((t) => t.externalId && ids.includes(t.externalId))
  if (exact.length) return { status: "importado", movementIds: exact.map((t) => t.id) }
  const entra = ["ingreso", "devolucion", "reversa"].includes(notice.type)
  const similar = own.filter((t) =>
    !t.externalId?.startsWith("email:") &&
    t.status === "confirmed" &&
    (notice.type === "pago" || t.direction === (entra ? "credit" : "debit")) &&
    t.amount.toString() === notice.amount.toString() &&
    Math.abs(t.date.getTime() - notice.date.getTime()) <= LATE_DAYS * DAY
  )
  return similar.length
    ? { status: "posible_registro", movementIds: similar.map((t) => t.id) }
    : { status: "no_registrado", movementIds: [] }
}

export async function listBankNotices(
  deps: BankNoticesDeps,
  userId: string,
  input: BankNoticesInput,
  now = new Date()
) {
  assertRange(input, todayKey(now))
  await assertReading(deps, userId)
  const registry = deps.registry ?? BANK_EMAIL_REGISTRY

  // Doble comprobación del dueño: el vínculo y su buzón deben ser de la persona del token.
  const links = (await deps.links.listByUser(userId)).filter((l) =>
    l.userId === userId && l.mailbox.userId === userId && l.status === "active" && l.bankId
  )
  const connected = await Promise.all(links.map(async (link) => {
    const { accounts } = await deps.store.listInstruments(link.bankId!)
    return { link, accounts, instruments: await sourceInstruments(deps.store, link) }
  }))
  if (input.accountId && !connected.some((c) => c.accounts.some((a) => a.id === input.accountId)))
    throw new PluginRejection("Esa cuenta no está conectada a un correo; elige una conectada o quita el filtro")

  const since = new Date(`${input.from}T00:00:00Z`)
  const until = new Date(Math.min(now.getTime(), Date.parse(input.to) + (LATE_DAYS + 1) * DAY))
  const unavailable = new Set<string>()
  const withheld = { unassigned: 0, unrecognized: 0 }
  const found = new Map<string, { notice: Notice; account: EmailStoredAccount; bankName: string }>()

  for (const mailbox of new Map(links.map((l) => [l.mailboxId, l.mailbox])).values()) {
    const here = connected.filter((c) => c.link.mailboxId === mailbox.id)
    const banks = [...new Set(here.map((c) => c.link.bankProvider))].map((key) => bankByKey(key, registry))
    let messages: BankEmailMessage[]
    try {
      if (mailbox.status === "reauth_required") throw new EmailReauthRequiredError()
      messages = await deps.mail.listMessagesSince(mailbox.id, since, until, banks.flatMap((b) => b.senders))
    } catch {
      // El detalle del proveedor puede traer datos del buzón: solo se dice qué banco no se pudo leer.
      for (const bank of banks) unavailable.add(bank.name)
      continue
    }
    for (const msg of messages) {
      const bank = routeEmail(msg, registry)
      if (!bank || !banks.includes(bank)) continue // no es de un banco conectado en este correo
      const notice = readNotice(msg, registry)
      if (!notice) {
        withheld.unrecognized++
        continue
      }
      const day = dayOf(notice.date)
      if (day < input.from || day > input.to) continue
      const sources = connected.filter((c) => c.link.bankProvider === bank.key)
      const owner = sourceForEvent(sources, mailbox.id, notice)
      const source = sources.find((c) => c.link === owner && c.link.mailboxId === mailbox.id)
      const account = source && notice.instrument && accountFor(notice.instrument, source.accounts)
      if (!account) {
        withheld.unassigned++
        continue
      }
      found.set(`${account.id}:${notice.externalId}`, { notice, account, bankName: bank.name })
    }
  }

  const txs = found.size
    ? await deps.transactions.listByUserPeriod(userId, {
        start: addDays(input.from, -LATE_DAYS), end: addDays(input.to, LATE_DAYS),
      })
    : []
  const items = [...found.values()]
    .map(({ notice, account, bankName }) => ({
      noticeId: deps.opaque(`${userId}:${account.id}:${notice.externalId}`),
      evidence: "aviso_correo" as const,
      type: notice.type,
      date: dayOf(notice.date),
      amount: notice.amount,
      description: safeText(notice.description),
      bank: bankName,
      account: { id: account.id, last4: last4Of(account) },
      knownTemplate: notice.knownTemplate,
      ...ledgerOf(notice, account.id, txs),
    }))
    .filter((n) =>
      (!input.accountId || n.account.id === input.accountId) &&
      (!input.type || n.type === input.type) &&
      (!input.status || n.status === input.status)
    )
    .sort((a, b) => b.date.localeCompare(a.date) || a.noticeId.localeCompare(b.noticeId))
  const end = input.offset + input.limit
  const hasMore = end < items.length
  return {
    items: items.slice(input.offset, end),
    total: items.length,
    offset: input.offset,
    limit: input.limit,
    hasMore,
    nextOffset: hasMore ? end : null,
    withheld,
    unavailableBanks: [...unavailable],
  }
}

const last4Of = (account: EmailStoredAccount) =>
  account.cardLast4 ?? (account.externalRef.length >= 4 ? account.externalRef.slice(-4) : null)
