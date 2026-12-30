import {
  EmailReauthRequiredError,
  type BankEmailMessage,
  type BankMailProvider,
  type EmailBankLinkRepository,
  type EmailBankLinkWithMailbox,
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
import { emailExternalId, groupMailCopies, type EmailInstrumentRef } from "../finance-use-cases/bank-email-map.ts"
import { noticeSenders, readTransferNotice, transferIssuer, transferTarget } from "../finance-use-cases/transfer-notice.ts"
import { parseCreditNotice } from "../finance-use-cases/bank-credit-notice.ts"
import {
  assertReading,
  type EmailSetupStore,
  type EmailStoredAccount,
} from "../finance-use-cases/email-connection-use-cases.ts"
import { identity, last4Of, sourceForEvent, sourceInstruments } from "../finance-use-cases/email-source.ts"
import { PluginRejection } from "./plugin-tools.ts"
import {
  BANK_NOTICE_HISTORY_DAYS,
  BANK_NOTICE_SPAN_DAYS,
  type BankNoticeStatus,
  type BankNoticeType,
} from "../../domain/plugin/bank-notice.domain.ts"

const DAY = 86_400_000
const LATE_DAYS = 3

export type BankNoticesDeps = {
  assertAuthorized(): Promise<void>
  links: Pick<EmailBankLinkRepository, "listByUser">
  mail: Pick<BankMailProvider, "listMessagesSince" | "listTransferMessages">
  store: Pick<EmailSetupStore, "listInstruments" | "transferAccounts">
  transactions: Pick<TransactionRepository, "listByUserPeriod">
  isPaused?: (userId: string) => Promise<boolean>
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

export function assertNoticeRange(
  { from, to }: Pick<BankNoticesInput, "from" | "to">,
  today: string,
  historyDays = BANK_NOTICE_HISTORY_DAYS
) {
  if (from > to) throw new PluginRejection("«from» no puede ser posterior a «to»")
  if (to > today) throw new PluginRejection("«to» no puede ser una fecha futura")
  if (from < addDays(today, -historyDays))
    throw new PluginRejection(`Solo se pueden consultar los últimos ${historyDays} días`)
  if (to >= addDays(from, BANK_NOTICE_SPAN_DAYS))
    throw new PluginRejection(`El rango admite hasta ${BANK_NOTICE_SPAN_DAYS} días; divide la consulta`)
}

export function safeText(raw: string): string {
  return raw
    .slice(0, 300)
    .normalize("NFKC")
    .replace(/https?:\S+|www\.\S+|\S+@\S+|\S+\.[a-z]{2,}\/\S*/gi, " ")
    .replace(/\.(?=[\p{L}]{2})/gu, " ")
    .replace(/[^\p{L}\p{N} .,&'*•!/()+-]/gu, " ")
    .replace(/\p{Nd}(?:[\s.,&'*•!/()+-]*\p{Nd}){3,}(?:-?[kK]\b)?/gu, " ")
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

function accountFor(ref: EmailInstrumentRef, accounts: EmailStoredAccount[]) {
  const matches = accounts.filter((a) => {
    if (ref.kind === "primary_checking") return a.accountType === "checking"
    if (ref.kind === "credit_card") return a.accountType === "credit_card" && a.cardLast4 === ref.last4
    return a.accountType === "checking" &&
      compareInstrument(identity(ref), { kind: "checking", ref: a.externalRef }) !== "different"
  })
  return matches.length === 1 ? matches[0] : null
}

type Found = { notice: Notice; account: EmailStoredAccount; bankName: string }
type Ledger = { status: BankNoticeStatus; movementIds: string[] }

function ledgerOf(found: Found[], txs: Transaction[]): Map<Found, Ledger> {
  const result = new Map<Found, Ledger>()
  const taken = new Set<string>()
  for (const f of found) {
    const ids = [f.notice.externalId, `${f.notice.externalId}:card`]
    const exact = txs.filter((t) => t.accountId === f.account.id && t.externalId && ids.includes(t.externalId))
    if (!exact.length) continue
    exact.forEach((t) => taken.add(t.id))
    result.set(f, { status: "importado", movementIds: exact.map((t) => t.id) })
  }
  const byDate = [...txs]
    .filter((t) => !t.externalId?.startsWith("email:"))
    .sort((a, b) => a.date.getTime() - b.date.getTime())
  const pending = found
    .filter((f) => !result.has(f))
    .sort((a, b) => a.notice.date.getTime() - b.notice.date.getTime())
  for (const f of pending) {
    const entra = ["ingreso", "devolucion", "reversa"].includes(f.notice.type)
    const match = byDate.find((t) =>
      !taken.has(t.id) &&
      t.accountId === f.account.id &&
      (f.notice.type === "pago" || t.direction === (entra ? "credit" : "debit")) &&
      t.amount.toString() === f.notice.amount.toString() &&
      Math.abs(t.date.getTime() - f.notice.date.getTime()) <= LATE_DAYS * DAY
    )
    if (!match) continue
    taken.add(match.id)
    result.set(f, { status: "posible_registro", movementIds: [match.id] })
  }
  for (const f of found) if (!result.has(f)) result.set(f, { status: "no_registrado", movementIds: [] })
  return result
}

function permissionKey(links: EmailBankLinkWithMailbox[]) {
  return JSON.stringify(links.map((l) => JSON.stringify([
    l.id, l.mailboxId, l.bankProvider, l.bankId, l.mailbox.status, l.mailbox.transfersSince?.getTime(),
  ])).sort())
}

export async function listBankNotices(
  deps: BankNoticesDeps,
  userId: string,
  input: BankNoticesInput,
  now = new Date()
) {
  assertNoticeRange(input, todayKey(now))
  await deps.assertAuthorized()
  await assertReading(deps, userId)
  const registry = deps.registry ?? BANK_EMAIL_REGISTRY

  const connections = async () => (await deps.links.listByUser(userId)).filter((l) =>
    l.userId === userId && l.mailbox.userId === userId && l.mailboxId === l.mailbox.id && l.status === "active" && l.bankId
  )
  const links = await connections()
  const expected = permissionKey(links)
  async function checkPermission() {
    await assertReading(deps, userId)
    if (permissionKey(await connections()) !== expected)
      throw new PluginRejection("Cambió el permiso de lectura. Revisa tus conexiones y vuelve a consultar.")
    await deps.assertAuthorized()
  }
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
  const found = new Map<string, Found>()
  const verified = links.length ? await deps.store.transferAccounts?.(userId) : undefined

  for (const mailbox of new Map(links.map((l) => [l.mailboxId, l.mailbox])).values()) {
    const here = connected.filter((c) => c.link.mailboxId === mailbox.id)
    const banks = [...new Set(here.map((c) => c.link.bankProvider))].map((key) => bankByKey(key, registry))
    let messages: BankEmailMessage[]
    const mailboxLinks = here.map((c) => c.link)
    const senders = noticeSenders(mailboxLinks, false, registry)
    await checkPermission()
    try {
      if (mailbox.status === "reauth_required") throw new EmailReauthRequiredError()
      messages = await deps.mail.listMessagesSince(mailbox.id, since, until, senders, undefined, undefined, checkPermission)
    } catch {
      for (const bank of banks) unavailable.add(bank.name)
      continue
    }
    if (mailbox.transfersSince && mailbox.transfersSince <= until) {
      await checkPermission()
      try {
        const externalSenders = noticeSenders(mailboxLinks, true, registry).filter((sender) => !senders.includes(sender))
        if (externalSenders.length) {
          const authorizedSince = new Date(Math.max(since.getTime(), mailbox.transfersSince.getTime()))
          if (!deps.mail.listTransferMessages) throw new Error("El proveedor no permite filtrar transferencias antes de leerlas")
          const accepts = (message: Pick<BankEmailMessage, "from" | "subject" | "receivedAt">) =>
            message.receivedAt >= authorizedSince && message.receivedAt <= until &&
            externalSenders.includes(message.from.trim().toLowerCase()) && Boolean(transferIssuer(message))
          messages = [...messages, ...(await deps.mail.listTransferMessages(mailbox.id, authorizedSince, until, externalSenders, accepts, checkPermission)).filter(accepts)]
        }
      } catch {
        for (const bank of banks) unavailable.add(bank.name)
        continue
      }
    }
    for (const { item: msg, conflict } of groupMailCopies(messages, (m) => m)) {
      if (conflict) {
        withheld.unrecognized++
        continue
      }
      const bank = routeEmail(msg, registry)
      const issuer = transferIssuer(msg)
      const linked = Boolean(bank && banks.includes(bank))
      if (!linked && (!issuer || !mailbox.transfersSince || msg.receivedAt < mailbox.transfersSince)) continue
      const transfer = issuer ? readTransferNotice(msg) : null
      if (transfer?.kind === "transfer") {
        const { transfer: credit } = transfer
        const day = dayOf(credit.date)
        if (day < input.from || day > input.to) continue
        if (credit.state !== "credit") {
          withheld.unrecognized++
          continue
        }
        const target = transferTarget(credit, here, verified)
        if (!target) {
          withheld.unassigned++
          continue
        }
        const notice: Notice = {
          type: "ingreso", amount: credit.amount, date: credit.date, receivedAt: msg.receivedAt,
          description: "Transferencia recibida", instrument: { kind: "checking", ref: credit.ref },
          cashLeg: null, externalId: emailExternalId(null, null, msg.internetMessageId, msg.id), knownTemplate: true,
        }
        found.set(`${target.account.id}:${notice.externalId}`, {
          notice, account: target.account, bankName: bankByKey(target.link.bankProvider, registry).name,
        })
        continue
      }
      const notice = linked ? readNotice(msg, registry) : null
      const day = notice ? dayOf(notice.date) : todayKey(msg.receivedAt)
      if (day < input.from || day > input.to) continue
      if (!notice || !bank) {
        withheld.unrecognized++
        continue
      }
      if (bank.key === "machbank" && notice.type === "ingreso" && notice.instrument?.kind === "checking") {
        const target = transferTarget({ bank: bank.key, ref: notice.instrument.ref, amount: notice.amount }, here, verified)
        if (!target) withheld.unassigned++
        else found.set(`${target.account.id}:${notice.externalId}`, { notice, account: target.account, bankName: bank.name })
        continue
      }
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
  const ledger = ledgerOf([...found.values()], txs)
  const items = [...ledger]
    .map(([{ notice, account, bankName }, registro]) => ({
      noticeId: deps.opaque(`${userId}:${account.id}:${notice.externalId}`),
      evidence: "aviso_correo" as const,
      type: notice.type,
      date: dayOf(notice.date),
      amount: notice.amount,
      description: safeText(notice.description),
      bank: bankName,
      account: { id: account.id, last4: last4Of(account) },
      knownTemplate: notice.knownTemplate,
      ...registro,
    }))
    .filter((n) =>
      (!input.accountId || n.account.id === input.accountId) &&
      (!input.type || n.type === input.type) &&
      (!input.status || n.status === input.status)
    )
    .sort((a, b) => b.date.localeCompare(a.date) || a.noticeId.localeCompare(b.noticeId))
  const end = input.offset + input.limit
  const hasMore = end < items.length
  await checkPermission()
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
