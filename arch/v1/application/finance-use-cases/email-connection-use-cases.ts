import { liveMailFilter, pendingRecords, prepareReadings, readingStatus, verifyPermission, type MailScope } from "./mailbox-intake.ts"
import { noticeSenders } from "./transfer-notice.ts"
import type { LunaProvider } from "./luna-email-reader.ts"
import type { ReaderOutcome } from "./mailbox-readers.ts"
import { sameEvent, type ReaderResult, type StoredReading, type ReadingStatus, type MailboxReadingStore } from "../../domain/finance/mailbox-reading.ts"
import { accountIdentities, digitsKind, type DigitsKind, findConflicts, last4Of, sourceForEvent, sourceInstruments } from "./email-source.ts"
import { compareInstrument, possibleCopy, type PriorNotice } from "../../domain/finance/email-source.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import { LockBusyError, withLockWaiting } from "../../../shared/mutex.ts"
import type { PushMessage } from "../../domain/notifications/push.domain.ts"
import { todayKey } from "../../../shared/today.ts"
import { SCAN_LOOKBACK_MONTHS } from "../../../../lib/onboarding-schemas.ts"
import type {
  BucketKind,
  CardType,
  Direction,
  InternalKind,
  MovementStatus,
} from "../../domain/finance/finance.domain.ts"
import {
  BankAlreadyLinkedError,
  BankLabelRequiredError,
  EmailConnectionNotFoundError,
  EmailDeltaExpiredError,
  EmailReauthRequiredError,
  EmailSetupStateError,
  type BankEmailMessage,
  ReadingPausedError,
  type BankMailProvider,
  type ReadProgress,
  type ConnectionMethodRepository,
  type EmailBankLink,
  type EmailBankLinkRepository,
  type EmailBankLinkWithMailbox,
  type EmailMailbox,
  type EmailMailboxRepository,
  type EmailSourceStore,
} from "../../domain/finance/email-connection.domain.ts"
import type { NotifiableMovement } from "../notification-use-cases/notification-rules.ts"
import {
  BANK_EMAIL_REGISTRY,
  bankByKey,
  routeEmail,
  type BankEmailDefinition,
  type BankEmailRegistry,
} from "./bank-email-registry.ts"
import {
  isCheckingInstrument,
  type EmailEvent,
  type ParsedEmail,
} from "./bank-email-map.ts"
import {
  detectCandidates,
  type EmailScanSummary,
} from "./bancochile-email-candidates.ts"
import {
  applyCreditPurchase,
  applyDebitToCash,
  applyInternalPayment,
  applyOverdraftPayment,
  type BucketAmounts,
} from "./email-projection.ts"

const SUBSCRIPTION_RENEW_WINDOW_MS = 24 * 60 * 60 * 1000


export type EmailBucketDef = {
  kind: BucketKind
  currency: CurrencyCode
  limitAmount: Money
  used: Money
  available: Money
}

export type EmailAccountDef = {
  key: string
  externalId: string
  name: string
  accountType: "checking" | "credit_card"
  currency: CurrencyCode
  balance: Money
  cardLast4: string
  card: { cardType: CardType; brand: string | null } | null
  buckets: EmailBucketDef[]
}

export type EmailMovementDef = {
  destination?: EmailEvent["destination"]
  bankReceivedAt?: Date
  accountKey: string
  bucketKind: BucketKind | null
  externalId: string
  date: Date
  description: string
  amount: Money
  direction: Direction
  status: MovementStatus
  isInternal: boolean
  internalKind?: InternalKind | null
}

export type EmailConfirmPersistInput = {
  linkId: string
  userId: string
  bankProvider: string
  bankName: string
  snapshotAt: Date
  accounts: EmailAccountDef[]
  movements: EmailMovementDef[]
}

export type EmailStoredAccount = {
  id: string
  accountType: string
  currency: CurrencyCode
  externalRef: string
  cardLast4: string | null
}

export type EmailStoredBucket = {
  reconciledAt?: Date | null
  id: string
  accountId: string
  kind: BucketKind
  currency: CurrencyCode
  limitAmount: Money
  used: Money
  available: Money
}

export type ResolvedEmailMovement = {
  balanceEffect?: "apply" | "history"
  bucketKind?: BucketKind
  destination?: EmailEvent["destination"]
  bankReceivedAt?: Date
  accountId: string
  bucketId: string | null
  externalId: string
  date: Date
  description: string
  amount: Money
  direction: Direction
  isInternal: boolean
  internalKind?: InternalKind | null
}

export interface EmailSetupStore {
  readings?: MailboxReadingStore
  transferAccounts?(userId: string): Promise<(bank: string, number: string) => string | null>
  priorNotices?(accountId: string, date: Date, changedAt: Date): Promise<PriorNotice[]>
  clearReplay?(linkId: string, mailboxId: string, since: Date): Promise<void>
  listActiveLinks?(userId: string): Promise<EmailBankLink[]>
  disconnectLink(userId: string, linkId: string, mailboxId: string, pendingOnly?: boolean): Promise<void>
  confirmSetup(input: EmailConfirmPersistInput): Promise<{
    bankId: string
    accounts: number
    cards: number
    movements: number
    ambiguous?: number
  }>
  listInstruments(
    bankId: string,
    activeForUser?: string
  ): Promise<{ accounts: EmailStoredAccount[]; buckets: EmailStoredBucket[] }>
  upsertMovements(
    userId: string,
    movements: ResolvedEmailMovement[],
    onlyMissing?: boolean
  ): Promise<{ createdExternalIds: string[]; ambiguousExternalIds: string[]; ownExternalIds?: string[] }>
  updateBucketAmounts(
    bucketId: string,
    amounts: BucketAmounts & { asOf: Date; reconciledAt?: Date }
  ): Promise<void>
  setAccountBalance(accountId: string, amount: Money): Promise<void>
  markBankSynced(bankId: string): Promise<void>
}

export type EmailConnectionDeps = {
  luna?: LunaProvider
  lunaReads?: Map<string, Promise<ReaderResult>>
  lunaAvailable?: () => Promise<boolean>
  countReaders?: (rows: (ReaderOutcome & { count: number })[]) => void
  sources?: EmailSourceStore
  withBankLock?: <T>(userId: string, work: (store?: EmailSetupStore) => Promise<T>) => Promise<T>
  mailboxes: EmailMailboxRepository
  links: EmailBankLinkRepository
  methods: ConnectionMethodRepository
  mail: BankMailProvider
  store: EmailSetupStore
  registry?: BankEmailRegistry
  matchRecurring?: (userId: string, externalIds: string[]) => Promise<number>
  runInstallments?: (userId: string, externalIds: string[]) => Promise<number>
  categorize?: (userId: string, maxPages: number) => Promise<number>
  notify?: (userId: string, movements: NotifiableMovement[]) => Promise<void>
  followIncome?: (userId: string) => Promise<void>
  notifyConnectionError?: (userId: string, message: PushMessage) => Promise<void>
  isPaused?: (userId: string) => Promise<boolean>
  scans?: ScanCache
}

type ScanWindow = { since: Date; parsed: ParsedEmail[] }
type RunningScan = { window: Promise<ScanWindow>; progress: { current: ReadProgress | null } }
export type ScanCache = Map<string, RunningScan>

function registryOf(deps: { registry?: BankEmailRegistry }): BankEmailRegistry {
  return deps.registry ?? BANK_EMAIL_REGISTRY
}


export function firstDayOfMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

async function requireLink(
  deps: Pick<EmailConnectionDeps, "links">,
  userId: string,
  linkId: string
): Promise<EmailBankLinkWithMailbox> {
  const link = await deps.links.findById(linkId)
  if (!link || link.userId !== userId) throw new EmailConnectionNotFoundError()
  return link
}

export async function assertReading(deps: Pick<EmailConnectionDeps, "isPaused">, userId: string) {
  if (await deps.isPaused?.(userId))
    throw new ReadingPausedError(
      "Pediste borrar tus datos y no estamos leyendo tu correo. Cancela la solicitud en Perfil para continuar."
    )
}

export async function requireMailbox(
  deps: Pick<EmailConnectionDeps, "mailboxes">,
  userId: string,
  mailboxId: string
): Promise<EmailMailbox> {
  const mailbox = await deps.mailboxes.findById(mailboxId)
  if (!mailbox || mailbox.userId !== userId)
    throw new EmailConnectionNotFoundError("No existe ese correo conectado")
  return mailbox
}

export function resolveEventTarget(
  event: EmailEvent,
  accounts: EmailStoredAccount[],
  buckets: EmailStoredBucket[]
): { accountId: string; bucketId: string | null } | null {
  const bucketOf = (
    accountId: string,
    kind: BucketKind,
    currency?: CurrencyCode
  ) =>
    buckets.find(
      (b) =>
        b.accountId === accountId &&
        b.kind === kind &&
        (!currency || b.currency === currency)
    ) ?? null

  if (
    event.paymentTarget === "credit_national" ||
    event.paymentTarget === "credit_international"
  ) {
    if (!event.instrument || event.instrument.kind !== "credit_card")
      return null
    const last4 = event.instrument.last4
    const matches = accounts.filter(
      (a) => a.accountType === "credit_card" && a.cardLast4 === last4
    )
    if (matches.length !== 1) return null
    const bucket = bucketOf(matches[0].id, event.paymentTarget)
    return bucket ? { accountId: matches[0].id, bucketId: bucket.id } : null
  }

  if (event.paymentTarget === "overdraft") {
    const target = resolveChecking(event, accounts)
    const cash = target && bucketOf(target.id, "cash")
    return cash ? { accountId: cash.accountId, bucketId: cash.id } : null
  }

  if (!event.instrument) return null

  if (event.instrument.kind === "credit_card") {
    const last4 = event.instrument.last4
    const matches = accounts.filter(
      (a) => a.accountType === "credit_card" && a.cardLast4 === last4
    )
    if (matches.length !== 1) return null
    const kind: BucketKind =
      event.amount.currency === "USD"
        ? "credit_international"
        : "credit_national"
    const bucket = bucketOf(matches[0].id, kind, event.amount.currency)
    return bucket ? { accountId: matches[0].id, bucketId: bucket.id } : null
  }

  const target = resolveChecking(event, accounts)
  if (!target) return null
  const cash = bucketOf(target.id, "cash")
  return { accountId: target.id, bucketId: cash?.id ?? null }
}

function resolveCheckingByRef(
  ref: string,
  accounts: EmailStoredAccount[]
): EmailStoredAccount | null {
  const matches = accounts.filter((a) => {
    if (a.accountType !== "checking") return false
    return compareInstrument({ kind: "checking", ref }, { kind: "checking", ref: a.externalRef }) !== "different"
  })
  return matches.length === 1 ? matches[0] : null
}

function resolveChecking(
  event: EmailEvent,
  accounts: EmailStoredAccount[]
): EmailStoredAccount | null {
  if (event.instrument?.kind === "primary_checking") {
    const checking = accounts.filter((a) => a.accountType === "checking")
    return checking.length === 1 ? checking[0] : null
  }
  if (!event.instrument || event.instrument.kind !== "checking") return null
  return resolveCheckingByRef(event.instrument.ref, accounts)
}

function resolveCashLeg(
  ref: string,
  accounts: EmailStoredAccount[],
  buckets: EmailStoredBucket[]
): { accountId: string; bucketId: string | null } | null {
  const target = resolveCheckingByRef(ref, accounts)
  if (!target) return null
  const cash = buckets.find(
    (b) => b.accountId === target.id && b.kind === "cash"
  )
  return { accountId: target.id, bucketId: cash?.id ?? null }
}

function isInternalEvent(event: EmailEvent): boolean {
  return event.kind !== "expense"
}

function internalKindOf(event: EmailEvent): InternalKind | null {
  if (!isInternalEvent(event)) return null
  return event.paymentTarget === "overdraft" ? "overdraft_payment" : "card_payment"
}

export function directionOf(event: EmailEvent): Direction {
  return isInternalEvent(event) && event.paymentTarget !== "overdraft"
    ? "credit"
    : "debit"
}


export type ConnectMailboxInput = {
  emailProvider: string
  emailAddress: string
  refreshToken: string
}

export async function connectMailbox(
  deps: Pick<EmailConnectionDeps, "mailboxes">,
  userId: string,
  input: ConnectMailboxInput
): Promise<{ mailbox: EmailMailbox; reconnected: boolean }> {
  const existing = await deps.mailboxes.findByAddress(
    userId,
    input.emailAddress,
    input.emailProvider
  )
  if (existing) {
    const mailbox = await deps.mailboxes.update(existing.id, {
      ...(existing.emailProvider !== input.emailProvider && {
        deltaLink: null, subscriptionId: null, subscriptionExpiresAt: null,
      }),
      ...(input.emailProvider === "gmail" && { subscriptionExpiresAt: null }),
      emailProvider: input.emailProvider,
      refreshToken: input.refreshToken,
      status: "active",
      lastError: null,
    })
    return { mailbox, reconnected: true }
  }
  const mailbox = await deps.mailboxes.create({
    userId,
    emailProvider: input.emailProvider,
    emailAddress: input.emailAddress,
    refreshToken: input.refreshToken,
  })
  return { mailbox, reconnected: false }
}


export type AddBankLinkInput = {
  mailboxId: string
  bankProvider: string
  label?: string | null
}

export async function addBankLink(
  deps: Pick<
    EmailConnectionDeps,
    "mailboxes" | "links" | "methods" | "registry" | "isPaused"
  >,
  userId: string,
  input: AddBankLinkInput
): Promise<EmailBankLink> {
  await assertReading(deps, userId)
  const bank = bankByKey(input.bankProvider, registryOf(deps))
  await requireMailbox(deps, userId, input.mailboxId)

  const existing = await deps.links.listByUser(userId)
  if (
    existing.some(
      (l) => l.mailboxId === input.mailboxId && l.bankProvider === bank.key
    )
  )
    throw new BankAlreadyLinkedError(bank.name)
  const label = input.label?.trim() || null
  if (existing.some((l) => l.bankProvider === bank.key) && !label)
    throw new BankLabelRequiredError(bank.name)

  await deps.methods.claim(userId, bank.key, input.mailboxId, "email")
  try {
    return await deps.links.create({
      mailboxId: input.mailboxId,
      userId,
      bankProvider: bank.key,
      label,
    })
  } catch (e) {
    await deps.methods
      .release(userId, bank.key, input.mailboxId, "email")
      .catch(() => {})
    throw e
  }
}

export function bankDisplayName(
  bankName: string,
  label: string | null
): string {
  return label ? `${bankName} ${label}` : bankName
}


export type ScanResult = EmailScanSummary & {
  conflicts?: Awaited<ReturnType<typeof findConflicts>>
  emailAddress: string
  bankProvider: string
  bankName: string
  debitOnly: boolean
  since: string
}

function monthsBefore(date: Date, months: number): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months, 1)
  )
}

const FALLBACK_MONTHS = 6

const SCAN_TTL_MS = 30 * 60_000
const SCAN_ERROR_TTL_MS = 60_000

const scanKey = (link: { id: string; mailboxId: string }) => `${link.mailboxId}:${link.id}`

function sharedScan(
  deps: Pick<EmailConnectionDeps, "mail" | "registry" | "scans">,
  link: EmailBankLinkWithMailbox,
  now: Date
): RunningScan {
  const { scans } = deps
  const key = scanKey(link)
  const running = scans?.get(key)
  if (running) return running
  const bank = bankByKey(link.bankProvider, registryOf(deps))
  const scanUntil = link.createdAt.getTime() <= now.getTime() ? link.createdAt : now
  const progress: RunningScan["progress"] = { current: null }
  const window = resolveScanWindow(deps, link.mailboxId, bank, scanUntil, (p) => { progress.current = p })
  const scan = { window, progress }
  if (scans) {
    scans.set(key, scan)
    const forget = () => { if (scans.get(key) === scan) scans.delete(key) }
    window.then(
      () => { setTimeout(forget, SCAN_TTL_MS).unref() },
      () => { setTimeout(forget, SCAN_ERROR_TTL_MS).unref() }
    )
  }
  return scan
}

async function deliverScan<T>(
  deps: Pick<EmailConnectionDeps, "scans">,
  link: EmailBankLinkWithMailbox,
  scan: RunningScan,
  result: Promise<T>
): Promise<T> {
  try {
    return await result
  } catch (error) {
    if (deps.scans?.get(scanKey(link)) === scan) deps.scans.delete(scanKey(link))
    throw error
  }
}

function sharedScanWindow(
  deps: Pick<EmailConnectionDeps, "mail" | "registry" | "scans">,
  link: EmailBankLinkWithMailbox,
  now: Date
): Promise<ScanWindow> {
  const scan = sharedScan(deps, link, now)
  return deliverScan(deps, link, scan, scan.window)
}

export type PendingScan = { pending: true; progress: ReadProgress | null }

export async function pollEmailScan(
  deps: Parameters<typeof scanEmailCandidates>[0],
  userId: string,
  linkId: string,
  waitMs: number
): Promise<ScanResult | PendingScan> {
  await assertReading(deps, userId)
  const link = await requireLink(deps, userId, linkId)
  if (!link.bankId) {
    const scan = sharedScan(deps, link, new Date())
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<false>((resolve) => { timer = setTimeout(resolve, waitMs, false) })
    const ready = await deliverScan(deps, link, scan, Promise.race([scan.window.then(() => true), timeout]))
      .finally(() => clearTimeout(timer))
    if (!ready) return { pending: true, progress: scan.progress.current }
  }
  return scanEmailCandidates(deps, userId, linkId)
}

async function resolveScanWindow(
  deps: Pick<EmailConnectionDeps, "mail" | "registry">,
  mailboxId: string,
  bank: BankEmailDefinition,
  scanUntil: Date,
  onProgress: (progress: ReadProgress | null) => void
): Promise<ScanWindow> {
  const window = {
    since: monthsBefore(scanUntil, SCAN_LOOKBACK_MONTHS),
    parsed: await parseBankMonth(deps, mailboxId, bank, monthsBefore(scanUntil, SCAN_LOOKBACK_MONTHS), scanUntil, onProgress),
  }
  const floor = monthsBefore(scanUntil, FALLBACK_MONTHS)
  let { since, parsed } = window
  while (!parsed.some((p) => p.ok)) {
    const until = new Date(since.getTime() - 1)
    onProgress(null)
    const last = await deps.mail.lastMessageDate(mailboxId, bank.senders, floor, until)
    if (!last) return window
    since = firstDayOfMonth(last)
    parsed = [...(await parseBankMonth(deps, mailboxId, bank, since, until, onProgress)), ...parsed]
  }
  return { since, parsed }
}

async function parseBankMonth(
  deps: Pick<EmailConnectionDeps, "mail" | "registry">,
  mailboxId: string,
  bank: BankEmailDefinition,
  since: Date,
  until: Date,
  onProgress?: (progress: ReadProgress) => void
): Promise<ParsedEmail[]> {
  const messages = await deps.mail.listMessagesSince(
    mailboxId,
    since,
    until,
    bank.senders,
    onProgress
  )
  return messages
    .filter((message) => message.receivedAt.getTime() <= until.getTime())
    .filter(
      (message) => routeEmail(message, registryOf(deps))?.key === bank.key
    )
    .map(bank.parse)
}

export async function scanEmailCandidates(
  deps: Pick<EmailConnectionDeps, "links" | "mail" | "registry" | "scans" | "isPaused"> & { store?: EmailSetupStore },
  userId: string,
  linkId: string,
  opts: { now?: Date } = {}
): Promise<ScanResult> {
  await assertReading(deps, userId)
  const link = await requireLink(deps, userId, linkId)
  if (link.bankId)
    throw new EmailSetupStateError(
      "Ese banco ya fue configurado; usa el refresco manual"
    )
  const bank = bankByKey(link.bankProvider, registryOf(deps))
  const { since, parsed } = await sharedScanWindow(deps, link, opts.now ?? new Date())
  const summary = detectCandidates(parsed)
  return {
    ...summary,
    conflicts: deps.store ? await findConflicts(deps.store, link, summary.candidates) : [],
    emailAddress: link.mailbox.emailAddress,
    bankProvider: bank.key,
    bankName: bankDisplayName(bank.name, link.label),
    debitOnly: bank.debitOnly ?? false,
    since: since.toISOString(),
  }
}

function uniqueEmailEvents(parsed: ParsedEmail[]): EmailEvent[] {
  const byId = new Map<string, EmailEvent | null>()
  for (const result of parsed) {
    if (!result.ok) continue
    const e = result.event
    const previous = byId.get(e.externalId)
    if (previous === null) continue
    if (previous && !sameEvent(previous, e)) {
      byId.set(e.externalId, null)
      continue
    }
    if (!previous || previous.receivedAt > e.receivedAt)
      byId.set(e.externalId, e)
  }
  return [...byId.values()]
    .filter((e): e is EmailEvent => !!e)
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
}


export type EmailSnapshotInput = {
  snapshotAt: Date
  checking: {
    ref: string
    cash: Money
    overdraft: { limit: Money; used: Money } | null
  } | null
  cards: {
    last4: string
    national: { limit: Money; used: Money } | null
    international: { limit: Money; used: Money } | null
  }[]
}

export type ConfirmResult = {
  bankId: string
  accounts: number
  cards: number
  movements: number
  skipped: number
}

export async function confirmEmailSetup(
  deps: EmailConnectionDeps,
  userId: string,
  linkId: string,
  input: EmailSnapshotInput,
  opts: { now?: Date } = {}
): Promise<ConfirmResult> {
  await assertReading(deps, userId)
  const link = await requireLink(deps, userId, linkId)
  if (link.bankId)
    throw new EmailSetupStateError("Ese banco ya fue configurado")
  if (!input.checking && input.cards.length === 0)
    throw new EmailSetupStateError(
      "Confirma al menos un instrumento (cuenta o tarjeta)"
    )
  const bank = bankByKey(link.bankProvider, registryOf(deps))
  if (bank.debitOnly && (input.checking?.overdraft || input.cards.length > 0))
    throw new EmailSetupStateError(
      `${bank.name} se configura solo con la cuenta y su tarjeta de débito`
    )
  const now = opts.now ?? new Date()
  const scanUntil =
    link.createdAt.getTime() <= now.getTime() ? link.createdAt : now

  const accounts: EmailAccountDef[] = []
  if (input.checking) {
    const ref = input.checking.ref.replace(/\D/g, "")
    if (ref.length < 4)
      throw new EmailSetupStateError(
        "El número de cuenta debe tener al menos 4 dígitos"
      )
    const buckets: EmailBucketDef[] = [
      {
        kind: "cash",
        currency: "CLP",
        limitAmount: Money.zero("CLP"),
        used: Money.zero("CLP"),
        available: input.checking.cash,
      },
    ]
    if (input.checking.overdraft) {
      const { limit, used } = input.checking.overdraft
      buckets.push({
        kind: "overdraft",
        currency: "CLP",
        limitAmount: limit,
        used,
        available: limit.subtract(used),
      })
    }
    accounts.push({
      key: "checking",
      externalId: accountExternalId(bank.key, "acct", ref),
      name: "Cuenta Corriente",
      accountType: "checking",
      currency: "CLP",
      balance: input.checking.cash,
      cardLast4: ref.slice(-4),
      card: { cardType: "debito", brand: null },
      buckets,
    })
  }
  for (const card of input.cards) {
    const last4 = card.last4.replace(/\D/g, "")
    if (!/^\d{4}$/.test(last4))
      throw new EmailSetupStateError(
        "Los últimos 4 de la tarjeta deben ser 4 dígitos"
      )
    if (!card.national && !card.international)
      throw new EmailSetupStateError(
        `La tarjeta ${last4} necesita al menos un cupo (nacional o internacional)`
      )
    const buckets: EmailBucketDef[] = []
    if (card.national) {
      buckets.push({
        kind: "credit_national",
        currency: "CLP",
        limitAmount: card.national.limit,
        used: card.national.used,
        available: card.national.limit.subtract(card.national.used),
      })
    }
    if (card.international) {
      buckets.push({
        kind: "credit_international",
        currency: "USD",
        limitAmount: card.international.limit,
        used: card.international.used,
        available: card.international.limit.subtract(card.international.used),
      })
    }
    accounts.push({
      key: `card:${last4}`,
      externalId: accountExternalId(bank.key, "card", last4),
      name: `Tarjeta de Crédito •••• ${last4}`,
      accountType: "credit_card",
      currency: "CLP",
      balance: card.national ? card.national.used.negate() : Money.zero("CLP"),
      cardLast4: last4,
      card: { cardType: "credito", brand: null },
      buckets,
    })
  }

  const gmail = link.mailbox.emailProvider === "gmail"
  const initialCursor = gmail && !link.mailbox.deltaLink
    ? await deps.mail.startDelta(link.mailboxId, now)
    : link.mailbox.deltaLink
  const parsed = [...(await sharedScanWindow(deps, link, now)).parsed]
  if (gmail && now > scanUntil)
    parsed.push(...await parseBankMonth(deps, link.mailboxId, bank, scanUntil, new Date()))

  const stored = toStoredForMapping(accounts)
  const otherLinks = (await deps.store.listActiveLinks?.(userId) ?? [])
    .filter(other => other.bankProvider === bank.key && other.id !== link.id)
  const sources = await Promise.all(otherLinks.map(async other => ({
    link: other, instruments: await sourceInstruments(deps.store, other),
  })))
  sources.push({ link, instruments: accountIdentities(stored.accounts) })
  const movements: EmailMovementDef[] = []
  let skipped = 0
  const events = uniqueEmailEvents(parsed)
  skipped += parsed.length - events.length

  const projected = new Map<string, EmailBucketDef>()
  for (const acc of accounts)
    for (const b of acc.buckets) projected.set(`${acc.key}:${b.kind}`, b)

  for (const event of events) {
    if (sources.length > 1 && sourceForEvent(sources, link.mailboxId, event) !== link) {
      skipped++
      continue
    }
    const target = resolveEventTarget(event, stored.accounts, stored.buckets)
    if (!target) {
      skipped++
      continue
    }
    let cashTarget: { accountId: string; bucketId: string | null } | null = null
    if (event.cashLeg) {
      cashTarget = resolveCashLeg(
        event.cashLeg.ref,
        stored.accounts,
        stored.buckets
      )
      if (!cashTarget) {
        skipped++
        continue
      }
    }
    const posterior = event.receivedAt.getTime() > input.snapshotAt.getTime()
    const debtExternalId = event.cashLeg
      ? `${event.externalId}:card`
      : event.externalId
    movements.push({
      accountKey: target.accountId,
      bucketKind: target.bucketId as BucketKind | null,
      externalId: debtExternalId,
      ...(event.destination && { destination: event.destination }),
      bankReceivedAt: event.receivedAt,
      date: event.date,
      description: event.description,
      amount: event.amount,
      direction: directionOf(event),
      status: "confirmed",
      isInternal: isInternalEvent(event),
      internalKind: internalKindOf(event),
    })
    if (posterior) applyEventToProjection(projected, target.accountId, event)
    if (event.cashLeg && cashTarget) {
      movements.push({
        accountKey: cashTarget.accountId,
        bucketKind: "cash",
        externalId: `${event.externalId}:cash`,
        bankReceivedAt: event.receivedAt,
        date: event.date,
        description: event.description,
        amount: event.cashLeg.amount,
        direction: "debit",
        status: "confirmed",
        isInternal: true,
        internalKind: internalKindOf(event),
      })
      if (posterior)
        applyCashDebitToProjection(
          projected,
          cashTarget.accountId,
          event.cashLeg.amount
        )
    }
  }

  for (const acc of accounts) {
    acc.buckets = acc.buckets.map(
      (b) => projected.get(`${acc.key}:${b.kind}`) ?? b
    )
    const cash = acc.buckets.find((b) => b.kind === "cash")
    const nat = acc.buckets.find((b) => b.kind === "credit_national")
    acc.balance = cash ? cash.available : nat ? nat.used.negate() : acc.balance
  }

  const { ambiguous = 0, ...result } = await deps.store.confirmSetup({
    linkId: link.id,
    userId,
    bankProvider: bank.key,
    bankName: bankDisplayName(bank.name, link.label),
    snapshotAt: input.snapshotAt,
    accounts,
    movements,
  })
  skipped += ambiguous
  deps.scans?.delete(scanKey(link))

  const mailbox = link.mailbox
  let deltaLink = initialCursor
  let subscriptionId = mailbox.subscriptionId
  let subscriptionExpiresAt = mailbox.subscriptionExpiresAt
  let lastError: string | null = null
  try {
    if (!deltaLink) deltaLink = await deps.mail.startDelta(mailbox.id, now)
  } catch {
    lastError = "No se pudo iniciar la sincronización incremental."
  }
  try {
    const sub = await deps.mail.ensureSubscription(mailbox.id)
    if (sub) {
      subscriptionId = sub.subscriptionId
      subscriptionExpiresAt = sub.expiresAt
    }
  } catch {
    lastError = "No se pudieron activar los avisos automáticos."
  }

  await deps.mailboxes.update(mailbox.id, {
    status: "active",
    deltaLink,
    subscriptionId,
    subscriptionExpiresAt,
    lastSyncedAt: now,
    lastError,
  })
  await deps.links.update(link.id, {
    skippedCount: link.skippedCount + skipped,
  })

  if (deps.categorize) await deps.categorize(userId, 3).catch(() => {})

  return { ...result, skipped }
}

export function accountExternalId(
  bankKey: string,
  kind: "acct" | "card",
  ref: string
): string {
  return `email:${bankKey}:${kind}:${ref}`
}

function toStoredForMapping(accounts: EmailAccountDef[]): {
  accounts: EmailStoredAccount[]
  buckets: EmailStoredBucket[]
} {
  return {
    accounts: accounts.map((a) => ({
      id: a.key,
      accountType: a.accountType,
      currency: a.currency,
      externalRef: a.externalId.replace(/\D/g, ""),
      cardLast4: a.cardLast4,
    })),
    buckets: accounts.flatMap((a) =>
      a.buckets.map((b) => ({
        id: b.kind,
        accountId: a.key,
        kind: b.kind,
        currency: b.currency,
        limitAmount: b.limitAmount,
        used: b.used,
        available: b.available,
      }))
    ),
  }
}

export function applyEventToProjection(
  projected: Map<string, EmailBucketDef>,
  accountKey: string,
  event: EmailEvent
): void {
  const get = (kind: BucketKind) =>
    projected.get(`${accountKey}:${kind}`) ?? null
  const set = (kind: BucketKind, amounts: BucketAmounts) => {
    const prev = projected.get(`${accountKey}:${kind}`)
    if (prev) projected.set(`${accountKey}:${kind}`, { ...prev, ...amounts })
  }

  if (event.kind === "expense" && isCheckingInstrument(event.instrument)) {
    const cash = get("cash")
    if (!cash) return
    const res = applyDebitToCash(cash, get("overdraft"), event.amount)
    set("cash", res.cash)
    if (res.overdraft) set("overdraft", res.overdraft)
    return
  }
  if (event.kind === "expense" && event.instrument?.kind === "credit_card") {
    const kind: BucketKind =
      event.amount.currency === "USD"
        ? "credit_international"
        : "credit_national"
    const bucket = get(kind)
    if (bucket) set(kind, applyCreditPurchase(bucket, event.amount))
    return
  }
  if (event.kind === "internal_payment" && event.paymentTarget === "overdraft") {
    const cash = get("cash")
    if (!cash) return
    const res = applyOverdraftPayment(cash, get("overdraft"), event.amount)
    set("cash", res.cash)
    if (res.overdraft) set("overdraft", res.overdraft)
    return
  }
  if (event.kind === "internal_payment" && event.paymentTarget) {
    const bucket = get(event.paymentTarget)
    if (bucket)
      set(event.paymentTarget, applyInternalPayment(bucket, event.amount))
  }
}

function applyCashDebitToProjection(
  projected: Map<string, EmailBucketDef>,
  accountKey: string,
  amount: Money
): void {
  const cash = projected.get(`${accountKey}:cash`)
  if (!cash) return
  const overdraft = projected.get(`${accountKey}:overdraft`) ?? null
  const res = applyDebitToCash(cash, overdraft, amount)
  projected.set(`${accountKey}:cash`, { ...cash, ...res.cash })
  if (overdraft && res.overdraft)
    projected.set(`${accountKey}:overdraft`, { ...overdraft, ...res.overdraft })
}


export type EmailSyncResult = {
  imported: number
  created: number
  skipped: number
  discarded: number
}

function mergeMessages(messages: BankEmailMessage[], extra: BankEmailMessage[]) {
  const seen = new Set(messages.map(message => message.id))
  return messages.concat(extra.filter(message => !seen.has(message.id)))
}

export async function importMailboxMessages(
  deps: EmailConnectionDeps, mailbox: EmailMailbox, links: EmailBankLink[], messages: BankEmailMessage[], now: Date, scope: MailScope
) {
  const mailboxId = mailbox.id
  const history = scope !== "live"
  const readings = await prepareReadings(deps, mailbox, links, messages, scope)
  const { batches } = readings
  let { discarded } = readings
  let pending = 0
  const omissions = new Map<EmailBankLink, number>()
  const suggestions = new Map<EmailBankLink, Date>()
  let imported = 0
  let skipped = 0
  const created: string[] = []
  const notifiable: NotifiableMovement[] = []
  const run = async (store = deps.store) => {
    const active = await store.listActiveLinks?.(mailbox.userId)
    if (store.readings) await verifyPermission(deps, mailbox, links, active)
    const current = active ?? links
    const localLinks = current.filter(l => l.mailboxId === mailboxId && l.userId === mailbox.userId)
    const records = await pendingRecords(store, localLinks, readings.pending)
    const receipts = new Map<EmailEvent, Omit<StoredReading, "reason">>()
    const record = (event: EmailEvent, reason: StoredReading["reason"], issue?: string) => {
      const receipt = receipts.get(event)
      if (receipt) records.push({ ...receipt, reason, ...(issue && { issues: [issue] }) })
    }
    const keys = [...batches.values()].flatMap(batch => batch.map(c => c.messageKey))
    const known = keys.length ? await store.readings?.known(mailbox.userId, mailboxId, keys, history) : undefined
    const timeline: { link: EmailBankLink; event: EmailEvent }[] = []
    for (const [bank, candidates] of batches) {
      const batch = known?.size ? candidates.filter(c => !known.has(c.messageKey)) : candidates
      discarded += candidates.length - batch.length
      if (!batch.length) continue
      const possible = current.filter(l => l.bankProvider === bank.key)
      const local = possible.filter(l => l.mailboxId === mailboxId)
      const events = uniqueEmailEvents(batch.map(c => c.parsed))
      const accepted = new Set(events.map(event => event.externalId))
      for (const { parsed, ...receipt } of batch) {
        if (!parsed.ok) continue
        receipts.set(parsed.event, receipt)
        if (local.length && !accepted.has(parsed.event.externalId))
          records.push({ ...receipt, reason: "conflict", issues: ["copies"] })
      }
      const omitted = batch.length - events.length
      if (local.length === 1) omissions.set(local[0], omitted)
      else discarded += omitted
      const sources = possible.length > 1 || !local.length || local[0].sourceChangedAt
        ? await Promise.all(possible.map(async link => ({ link, instruments: await sourceInstruments(store, link) })))
        : null
      for (const event of events) {
        const owner = sources ? sourceForEvent(sources, mailboxId, event) : local[0]
        if (!owner || owner.mailboxId !== mailboxId) {
          if (owner && !suggestions.has(owner) && event.receivedAt > (owner.sourceChangedAt ?? owner.createdAt))
            suggestions.set(owner, event.receivedAt)
          if (!owner && local.length) record(event, "unmatched", "instrument")
          discarded++
          continue
        }
        timeline.push({ link: owner, event })
      }
    }
    if (timeline.some(({ event }) => event.destination))
      timeline.sort((a, b) => a.event.receivedAt.getTime() - b.event.receivedAt.getTime())
    const groups: { link: EmailBankLink; events: EmailEvent[] }[] = []
    for (const { link, event } of timeline) {
      const last = groups.at(-1)
      if (last?.link === link && event.destination?.bankKey !== link.bankProvider)
        last.events.push(event)
      else groups.push({ link, events: [event] })
    }
    for (const { link, events } of groups) {
      const res = await importIntoLink({ ...deps, store }, link, events, now, history, record)
      imported += res.imported
      omissions.set(link, (omissions.get(link) ?? 0) + res.skipped)
      created.push(...res.created)
      notifiable.push(...res.notifiable)
    }
    if (records.length && store.readings)
      pending = await store.readings.save(mailbox.userId, mailbox.id, records)
  }
  if (batches.size || readings.pending.length) {
    const save = () => deps.withBankLock ? deps.withBankLock(mailbox.userId, run) : run()
    if (history) await withLockWaiting(`email:${mailbox.userId}`, save)
    else await save()
  }
  if (!history) {
    for (const [link, since] of suggestions)
      await deps.sources?.suggest(mailbox.userId, link.id, link.mailboxId, mailboxId, since)
  }
  for (const [link, count] of omissions) {
    skipped += count
    if (!history) await deps.links.update(link.id, { skippedCount: link.skippedCount + count })
  }
  if (history) await afterImport(deps, mailbox, created, [])
  return { imported, created, skipped, discarded, pending, notifiable }
}

async function afterImport(deps: EmailConnectionDeps, mailbox: EmailMailbox, created: string[], notifiable: NotifiableMovement[]) {
  if (created.length > 0) {
    if (deps.runInstallments)
      await deps.runInstallments(mailbox.userId, created).catch(() => {})
    if (deps.matchRecurring)
      await deps.matchRecurring(mailbox.userId, created).catch(() => {})
    if (deps.followIncome) await deps.followIncome(mailbox.userId).catch(() => {})
    if (deps.categorize) await deps.categorize(mailbox.userId, 1).catch(() => {})
    if (deps.notify && notifiable.length > 0)
      await deps.notify(mailbox.userId, notifiable).catch(() => {})
  }
}

export async function syncMailbox(
  deps: EmailConnectionDeps,
  mailboxId: string,
  opts: {
    now?: Date
    messages?: BankEmailMessage[]
    reprocessSince?: Date
  } = {}
): Promise<EmailSyncResult> {
  const mailbox = await deps.mailboxes.findById(mailboxId)
  if (!mailbox)
    throw new EmailConnectionNotFoundError("No existe ese correo conectado")
  if (mailbox.status === "reauth_required") throw new EmailReauthRequiredError()
  if (await deps.isPaused?.(mailbox.userId))
    return { imported: 0, created: 0, skipped: 0, discarded: 0 }
  const links = deps.store.listActiveLinks
    ? await deps.store.listActiveLinks(mailbox.userId)
    : (await deps.links.listByMailbox(mailboxId)).filter(l => l.bankId !== null)
  const now = opts.now ?? new Date()
  const senders = noticeSenders(links, !!mailbox.transfersSince && links.some(l => l.mailboxId === mailboxId), registryOf(deps))
  const accepts = liveMailFilter(mailbox, links, registryOf(deps))
  const recovery = links.filter(l => l.mailboxId === mailboxId && l.replaySince)

  let messages: BankEmailMessage[]
  let deltaLink = mailbox.deltaLink
  const gmail = mailbox.emailProvider === "gmail"
  const fallbackSince = opts.reprocessSince && opts.reprocessSince < mailbox.createdAt
    ? opts.reprocessSince
    : mailbox.createdAt
  try {
    if (opts.messages) {
      messages = opts.messages
    } else if (opts.reprocessSince && !gmail) {
      if (recovery.length && !deltaLink) deltaLink = await deps.mail.startDelta(mailboxId, now)
      messages = senders.length
        ? await deps.mail.listMessagesSince(
            mailbox.id,
            opts.reprocessSince,
            undefined,
            senders,
            undefined,
            accepts
          )
        : []
    } else if (mailbox.deltaLink) {
      try {
        const res = await deps.mail.runDelta(mailbox.id, mailbox.deltaLink, senders, accepts)
        messages = res.messages
        deltaLink = res.deltaLink
        if (gmail && opts.reprocessSince && senders.length) {
          const recent = await deps.mail.listMessagesSince(mailboxId, opts.reprocessSince, undefined, senders, undefined, accepts)
          messages = mergeMessages(messages, recent)
        }
      } catch (error) {
        if (!(error instanceof EmailDeltaExpiredError)) throw error
        deltaLink = await deps.mail.startDelta(mailbox.id, now)
        messages = senders.length
          ? await deps.mail.listMessagesSince(mailbox.id, fallbackSince, undefined, senders, undefined, accepts)
          : []
      }
    } else {
      const since = gmail ? fallbackSince : mailbox.lastSyncedAt ?? firstDayOfMonth(now)
      deltaLink = await deps.mail.startDelta(mailbox.id, now)
      messages = senders.length
        ? await deps.mail.listMessagesSince(mailbox.id, since, undefined, senders, undefined, accepts)
        : []
    }
    for (const link of recovery) {
      if (opts.reprocessSince && opts.reprocessSince <= link.replaySince!) continue
      const bank = bankByKey(link.bankProvider, registryOf(deps))
      const pending = await deps.mail.listMessagesSince(mailboxId, link.replaySince!, undefined, bank.senders, undefined, accepts)
      messages = mergeMessages(messages, pending)
    }
  } catch (e) {
    await markSyncError(deps, mailbox, e as Error)
    throw e
  }

  const { imported, created, skipped, discarded, notifiable } =
    await importMailboxMessages(deps, mailbox, links, messages, now, "live")
  for (const link of recovery)
    await deps.store.clearReplay?.(link.id, mailboxId, link.replaySince!)

  let subscriptionId = mailbox.subscriptionId
  let subscriptionExpiresAt = mailbox.subscriptionExpiresAt
  let renewalError: unknown = null
  const needsRenewal =
    (gmail && mailbox.subscriptionId === `gmail:${mailbox.id}`) ||
    !mailbox.subscriptionExpiresAt ||
    mailbox.subscriptionExpiresAt.getTime() - now.getTime() <
      SUBSCRIPTION_RENEW_WINDOW_MS
  if (needsRenewal) {
    try {
      const sub = await deps.mail.ensureSubscription(mailbox.id)
      if (sub) {
        subscriptionId = sub.subscriptionId
        subscriptionExpiresAt = sub.expiresAt
      }
    } catch (e) {
      renewalError = e
    }
  }

  await deps.mailboxes.update(mailbox.id, {
    deltaLink,
    subscriptionId,
    subscriptionExpiresAt,
    lastSyncedAt: now,
    discardedCount:
      mailbox.discardedCount + (opts.reprocessSince ? 0 : discarded),
  })
  if (renewalError) await markSyncError(deps, mailbox, renewalError)
  else await deps.mailboxes.updateIfState(mailbox.id, mailbox, { status: "active", lastError: null })

  await afterImport(deps, mailbox, created, notifiable)
  return { imported, created: created.length, skipped, discarded }
}

export async function syncUserMailboxes(
  deps: EmailConnectionDeps,
  userId: string,
  opts: { now?: Date; reprocessSince?: Date } = {}
): Promise<EmailSyncResult> {
  await assertReading(deps, userId)
  const mailboxes = await deps.mailboxes.listByUser(userId)
  if (mailboxes.length === 0) throw new EmailConnectionNotFoundError()
  const total: EmailSyncResult = {
    imported: 0,
    created: 0,
    skipped: 0,
    discarded: 0,
  }
  let firstFailure: unknown
  for (const mailbox of mailboxes) {
    if (mailbox.status === "reauth_required") continue
    try {
      const res = await syncMailbox(deps, mailbox.id, opts)
      total.imported += res.imported
      total.created += res.created
      total.skipped += res.skipped
      total.discarded += res.discarded
    } catch (error) {
      firstFailure ??= error
    }
  }
  if (firstFailure) throw firstFailure
  return total
}

function emailBalanceEffect(event: EmailEvent, bucket: EmailStoredBucket | undefined, link: EmailBankLink): "apply" | "history" {
  const cutoff = bucket?.reconciledAt ?? link.lastBalanceReconciledAt
  return event.receivedAt.getTime() <= (cutoff?.getTime() ?? 0) ||
    (bucket?.reconciledAt && event.date.toISOString().slice(0, 10) < todayKey(bucket.reconciledAt))
    ? "history" : "apply"
}

async function importIntoLink(
  deps: EmailConnectionDeps,
  link: EmailBankLink,
  events: EmailEvent[],
  now: Date,
  history: boolean,
  record: (event: EmailEvent, reason: StoredReading["reason"], issue?: string) => void
): Promise<{
  imported: number
  skipped: number
  created: string[]
  notifiable: NotifiableMovement[]
}> {
  let skipped = 0
  const { accounts, buckets } = await deps.store.listInstruments(link.bankId!)
  const resolved: ResolvedEmailMovement[] = []
  const byExternalId = new Map<string, EmailEvent>()
  for (const event of events) {
    const target = resolveEventTarget(event, accounts, buckets)
    if (!target) {
      record(event, "unmatched", "instrument")
      skipped++
      continue
    }
    let cashTarget: { accountId: string; bucketId: string | null } | null = null
    if (event.cashLeg) {
      cashTarget = resolveCashLeg(event.cashLeg.ref, accounts, buckets)
      if (!cashTarget) {
        record(event, "unmatched", "cash_account")
        skipped++
        continue
      }
    }
    const debtExternalId = event.cashLeg
      ? `${event.externalId}:card`
      : event.externalId
    if (link.sourceChangedAt && deps.store.priorNotices && event.date <= link.sourceChangedAt) {
      const previous = await deps.store.priorNotices(target.accountId, event.date, link.sourceChangedAt)
      if (possibleCopy({
        externalId: debtExternalId, description: event.description,
        amount: event.amount.toDecimalString(), currency: event.amount.currency,
        direction: directionOf(event), bankReceivedAt: event.receivedAt,
      }, link.sourceChangedAt, previous)) {
        record(event, "conflict", "duplicate")
        skipped++
        continue
      }
    }
    resolved.push({
      accountId: target.accountId,
      bucketId: target.bucketId,
      bucketKind: buckets.find(b => b.id === target.bucketId)?.kind,
      balanceEffect: emailBalanceEffect(event, buckets.find(b => b.id === target.bucketId), link),
      externalId: debtExternalId,
      ...(event.destination && { destination: event.destination }),
      bankReceivedAt: event.receivedAt,
      date: event.date,
      description: event.description,
      amount: event.amount,
      direction: directionOf(event),
      isInternal: isInternalEvent(event),
      internalKind: internalKindOf(event),
    })
    byExternalId.set(debtExternalId, event)
    if (event.cashLeg && cashTarget) {
      const cashExternalId = `${event.externalId}:cash`
      resolved.push({
        accountId: cashTarget.accountId,
        bucketId: cashTarget.bucketId,
        bucketKind: buckets.find(b => b.id === cashTarget.bucketId)?.kind,
        balanceEffect: emailBalanceEffect(event, buckets.find(b => b.id === cashTarget.bucketId), link),
        externalId: cashExternalId,
        bankReceivedAt: event.receivedAt,
        date: event.date,
        description: event.description,
        amount: event.cashLeg.amount,
        direction: "debit",
        isInternal: true,
        internalKind: internalKindOf(event),
      })
      byExternalId.set(cashExternalId, event)
    }
  }

  resolved.sort((a, b) => a.date.toISOString().slice(0, 10).localeCompare(b.date.toISOString().slice(0, 10)) || (a.bankReceivedAt?.getTime() ?? 0) - (b.bankReceivedAt?.getTime() ?? 0))
  const { createdExternalIds, ambiguousExternalIds, ownExternalIds = [] } = await deps.store.upsertMovements(
    link.userId,
    resolved,
    history
  )
  const ambiguous = new Set(ambiguousExternalIds.map(id => byExternalId.get(id)))
  for (const event of new Set(byExternalId.values()))
    if (ambiguous.has(event)) record(event, "conflict", "duplicate")
    else record(event, "processed")
  skipped += ambiguousExternalIds.length

  const current = ownExternalIds.length
    ? (await deps.store.listInstruments(link.bankId!)).buckets
    : buckets
  const bucketById = new Map(current.map((b) => [b.id, { ...b }]))
  const touchedAccounts = new Set<string>()
  const createdSet = new Set(createdExternalIds)
  for (const mov of resolved) {
    const event = byExternalId.get(mov.externalId)
    if (!event) continue
    if (
      !createdSet.has(mov.externalId) || mov.balanceEffect === "history"
    )
      continue
    if (event.cashLeg && mov.externalId === `${event.externalId}:cash`) {
      applyCashDebitToStoredBuckets(
        bucketById,
        mov.accountId,
        event.cashLeg.amount
      )
    } else {
      applyEventToStoredBuckets(bucketById, mov.accountId, event)
    }
    touchedAccounts.add(mov.accountId)
  }
  for (const accountId of touchedAccounts) {
    const accBuckets = [...bucketById.values()].filter(
      (b) => b.accountId === accountId
    )
    for (const b of accBuckets) {
      await deps.store.updateBucketAmounts(b.id, {
        limitAmount: b.limitAmount,
        used: b.used,
        available: b.available,
        asOf: now,
      })
    }
    const cash = accBuckets.find((b) => b.kind === "cash")
    const nat = accBuckets.find((b) => b.kind === "credit_national")
    if (cash) await deps.store.setAccountBalance(accountId, cash.available)
    else if (nat)
      await deps.store.setAccountBalance(accountId, nat.used.negate())
  }

  await deps.store.markBankSynced(link.bankId!)

  const notifiable: NotifiableMovement[] = resolved
    .filter((m) => createdSet.has(m.externalId) && !m.isInternal && !ownExternalIds.includes(m.externalId))
    .map((m) => ({
      description: m.description,
      amount: m.amount.toMajor(),
      currency: m.amount.currency,
      direction: m.direction,
      externalId: m.externalId,
      date: m.date,
    }))

  return {
    imported: resolved.length - ambiguousExternalIds.length,
    skipped,
    created: createdExternalIds,
    notifiable,
  }
}

export function applyEventToStoredBuckets(
  bucketById: Map<string, EmailStoredBucket>,
  accountId: string,
  event: EmailEvent
): void {
  const ofKind = (kind: BucketKind) =>
    [...bucketById.values()].find(
      (b) => b.accountId === accountId && b.kind === kind
    ) ?? null
  const set = (bucket: EmailStoredBucket | null, amounts: BucketAmounts) => {
    if (bucket) bucketById.set(bucket.id, { ...bucket, ...amounts })
  }

  if (event.kind === "expense" && isCheckingInstrument(event.instrument)) {
    const cash = ofKind("cash")
    if (!cash) return
    const od = ofKind("overdraft")
    const res = applyDebitToCash(cash, od, event.amount)
    set(cash, res.cash)
    if (od && res.overdraft) set(od, res.overdraft)
    return
  }
  if (event.kind === "expense" && event.instrument?.kind === "credit_card") {
    const kind: BucketKind =
      event.amount.currency === "USD"
        ? "credit_international"
        : "credit_national"
    const bucket = ofKind(kind)
    if (bucket) set(bucket, applyCreditPurchase(bucket, event.amount))
    return
  }
  if (event.kind === "internal_payment" && event.paymentTarget === "overdraft") {
    const cash = ofKind("cash")
    if (!cash) return
    const od = ofKind("overdraft")
    const res = applyOverdraftPayment(cash, od, event.amount)
    set(cash, res.cash)
    if (od && res.overdraft) set(od, res.overdraft)
    return
  }
  if (event.kind === "internal_payment" && event.paymentTarget) {
    const bucket = ofKind(event.paymentTarget)
    if (bucket) set(bucket, applyInternalPayment(bucket, event.amount))
  }
}

function applyCashDebitToStoredBuckets(
  bucketById: Map<string, EmailStoredBucket>,
  accountId: string,
  amount: Money
): void {
  const ofKind = (kind: BucketKind) =>
    [...bucketById.values()].find(
      (b) => b.accountId === accountId && b.kind === kind
    ) ?? null
  const cash = ofKind("cash")
  if (!cash) return
  const od = ofKind("overdraft")
  const res = applyDebitToCash(cash, od, amount)
  bucketById.set(cash.id, { ...cash, ...res.cash })
  if (od && res.overdraft) bucketById.set(od.id, { ...od, ...res.overdraft })
}

export async function markSyncError(
  deps: Pick<EmailConnectionDeps, "mailboxes" | "notifyConnectionError">,
  mailbox: EmailMailbox,
  error: unknown
): Promise<void> {
  if (error instanceof LockBusyError || error instanceof EmailConnectionNotFoundError) return
  const reauth = error instanceof Error && error.name === "EmailReauthRequiredError"
  const status = reauth ? "reauth_required" : "error"
  const lastError = reauth
    ? "La autorización del correo venció o fue revocada. Reconecta tu correo en Inicio → Conectar banco."
    : "No se pudo actualizar la conexión de correo. Puedes reintentar con Sincronizar."
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await deps.mailboxes.findById(mailbox.id)
    if (!current || current.status === "reauth_required" || current.status === status) return
    if (!await deps.mailboxes.updateIfState(mailbox.id, current, { status, lastError })) continue
    await deps.notifyConnectionError?.(mailbox.userId, {
      title: reauth ? "Reconecta tu correo" : "Falló la conexión de correo",
      body: lastError,
      url: "/dashboard",
      tag: `email-connection:${mailbox.id}`,
    }).catch(() => {})
    return
  }
}

export async function renewMailboxSubscriptions(
  deps: Pick<EmailConnectionDeps, "mailboxes" | "mail" | "notifyConnectionError">,
  now = new Date()
) {
  const mailboxes = await deps.mailboxes.listForSubscriptionRenewal(new Date(now.getTime() + SUBSCRIPTION_RENEW_WINDOW_MS))
  let renewed = 0
  let failed = 0
  for (const mailbox of mailboxes) {
    if (mailbox.status === "reauth_required") continue
    try {
      const sub = await deps.mail.ensureSubscription(mailbox.id)
      if (sub) {
        await deps.mailboxes.update(mailbox.id, {
          subscriptionId: sub.subscriptionId, subscriptionExpiresAt: sub.expiresAt,
        })
        await deps.mailboxes.updateIfState(mailbox.id, mailbox, { status: "active", lastError: null })
        renewed++
      }
    } catch (error) {
      failed++
      await markSyncError(deps, mailbox, error)
    }
  }
  return { checked: mailboxes.length, renewed, failed }
}

export async function syncWebhookMessages(deps: EmailConnectionDeps, mailbox: EmailMailbox, messageIds: string[]) {
  if (await deps.isPaused?.(mailbox.userId)) return
  try {
    const current = await requireMailbox(deps, mailbox.userId, mailbox.id)
    if (current.status === "reauth_required") return
    const links = deps.store.listActiveLinks
      ? await deps.store.listActiveLinks(mailbox.userId)
      : (await deps.links.listByMailbox(mailbox.id)).filter(l => l.bankId !== null)
    const accepts = liveMailFilter(current, links, registryOf(deps))
    const messages: BankEmailMessage[] = []
    for (const id of new Set(messageIds)) {
      const message = await deps.mail.fetchMessage(mailbox.id, id, accepts)
      if (message) messages.push(message)
    }
    await syncMailbox(deps, mailbox.id, { messages })
  } catch (error) {
    await markSyncError(deps, mailbox, error)
    throw error
  }
}


export async function disconnectBankLink(
  deps: Pick<
    EmailConnectionDeps,
    "mailboxes" | "links" | "methods" | "mail" | "store"
  >,
  userId: string,
  linkId: string,
  pendingOnly = false
): Promise<void> {
  const link = await requireLink(deps, userId, linkId)
  await removeLink(deps, userId, link, pendingOnly)
  const remaining = await deps.links.listByMailbox(link.mailboxId)
  if (remaining.length === 0) await removeMailbox(deps, link.mailboxId)
}

export async function disconnectBankById(
  deps: Pick<
    EmailConnectionDeps,
    "mailboxes" | "links" | "methods" | "mail" | "store"
  >,
  userId: string,
  bankId: string
): Promise<void> {
  const link = (await deps.links.listByUser(userId)).find(
    (l) => l.bankId === bankId
  )
  if (!link)
    throw new EmailConnectionNotFoundError(
      "Ese banco no tiene una conexión de correo"
    )
  await disconnectBankLink(deps, userId, link.id)
}

export async function disconnectMailbox(
  deps: Pick<
    EmailConnectionDeps,
    "mailboxes" | "links" | "methods" | "mail" | "store"
  >,
  userId: string,
  mailboxId: string
): Promise<void> {
  await requireMailbox(deps, userId, mailboxId)
  const links = await deps.links.listByMailbox(mailboxId)
  for (const link of links) await removeLink(deps, userId, link)
  await removeMailbox(deps, mailboxId)
}

async function removeLink(
  deps: Pick<EmailConnectionDeps, "store">,
  userId: string,
  link: EmailBankLink,
  pendingOnly = false
) {
  if (pendingOnly && (link.bankId || link.status !== "pending_setup"))
    throw new EmailSetupStateError("El banco ya fue confirmado. Actualiza la lista de correos.")
  await deps.store.disconnectLink(userId, link.id, link.mailboxId, pendingOnly)
}

async function removeMailbox(
  deps: Pick<EmailConnectionDeps, "mailboxes" | "mail">,
  mailboxId: string
): Promise<void> {
  await deps.mail.deleteSubscription(mailboxId).catch(() => {})
  await deps.mailboxes.delete(mailboxId)
}


export type EmailBankLinkDTO = {
  instruments: { kind: "checking" | "credit_card"; last4: string }[]
  suggestedMailboxId: string | null
  id: string
  bankProvider: string
  bankId: string | null
  bankName: string
  label: string | null
  pendingSetup: boolean
  skippedCount: number
  cards: { id: string; accountType: string; last4: string | null; digitsKind: DigitsKind; confirmedAt: string | null }[]
}

export type EmailMailboxDTO = {
  reading?: ReadingStatus
  id: string
  emailProvider: string
  emailAddress: string
  status: string
  lastSyncedAt: string | null
  lastError: string | null
  discardedCount: number
  webhookActive: boolean
  banks: EmailBankLinkDTO[]
}

export type EmailConnectionViewDTO = {
  mailboxes: EmailMailboxDTO[]
  availableBanks: { key: string; name: string }[]
}

export async function getEmailConnectionView(
  deps: Pick<EmailConnectionDeps, "mailboxes" | "links" | "registry"> & {
    store: Pick<EmailSetupStore, "listInstruments" | "readings">
    lunaAvailable?: () => Promise<boolean>
    webhookConfigured: (provider: string) => boolean
  },
  userId: string
): Promise<EmailConnectionViewDTO> {
  const [mailboxes, links] = await Promise.all([
    deps.mailboxes.listByUser(userId),
    deps.links.listByUser(userId),
  ])
  const registry = registryOf(deps)
  const stored = new Map(await Promise.all(links.map(async link => {
    const { accounts, buckets } = link.bankId
      ? await deps.store.listInstruments(link.bankId)
      : { accounts: [], buckets: [] }
    return [link.id, {
      instruments: accountIdentities(accounts).map(({kind, ref}) => ({kind, last4: ref.slice(-4)})),
      cards: accounts.map(a => ({
        id: a.id,
        accountType: a.accountType,
        last4: last4Of(a),
        digitsKind: digitsKind({ ...a, provider: link.bankProvider }),
        confirmedAt: buckets
          .filter(b => b.accountId === a.id)
          .flatMap(b => (b.reconciledAt ?? link.lastBalanceReconciledAt)?.toISOString() ?? [])
          .sort()[0] ?? null,
      })).sort((a, b) => a.accountType.localeCompare(b.accountType) || (a.last4 ?? "").localeCompare(b.last4 ?? "")),
    }] as const
  })))
  const now = Date.now()
  const readings = deps.store.readings
  const available = readings && mailboxes.length ? await deps.lunaAvailable?.() ?? false : false
  const preferences = readings ? await Promise.all(mailboxes.map(m => readingStatus(readings, m, links, available))) : []
  return {
    mailboxes: mailboxes.map((m, index) => ({
      ...(preferences[index] && { reading: preferences[index] }),
      id: m.id,
      emailProvider: m.emailProvider,
      emailAddress: m.emailAddress,
      status: m.status,
      lastSyncedAt: m.lastSyncedAt?.toISOString() ?? null,
      lastError: m.lastError,
      discardedCount: m.discardedCount,
      webhookActive:
        m.status === "active" &&
        Boolean(m.subscriptionId) &&
        (m.subscriptionExpiresAt?.getTime() ?? 0) > now &&
        deps.webhookConfigured(m.emailProvider),
      banks: links
        .filter((l) => l.mailboxId === m.id)
        .map((l) => {
          const bank = registry.find((b) => b.key === l.bankProvider)
          return {
            id: l.id,
            instruments: stored.get(l.id)?.instruments ?? [],
            cards: stored.get(l.id)?.cards ?? [],
            suggestedMailboxId: mailboxes.find(other => other.id === l.suggestedMailboxId)?.id ?? null,
            bankProvider: l.bankProvider,
            bankId: l.bankId,
            bankName: bankDisplayName(bank?.name ?? l.bankProvider, l.label),
            label: l.label,
            pendingSetup: !l.bankId,
            skippedCount: l.skippedCount,
          }
        }),
    })),
    availableBanks: registry.map((b) => ({ key: b.key, name: b.name })),
  }
}
