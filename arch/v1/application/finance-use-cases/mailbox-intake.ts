import { createHash } from "node:crypto"
import {
  EmailSetupStateError,
  type EmailMailbox,
  type EmailBankLink,
  type BankEmailMessage,
  type MailFilter,
} from "../../domain/finance/email-connection.domain.ts"
import type {
  ReaderResult,
  ReadingMode,
  StoredReading,
  TransferNotice,
  ReadingStatus,
  MailboxReadingStore,
} from "../../domain/finance/mailbox-reading.ts"
import {
  routeEmail,
  type BankEmailDefinition,
  type BankEmailRegistry,
} from "./bank-email-registry.ts"
import {
  htmlToText,
  financialFields,
  hasDiscountAmount,
  groupMailCopies,
  messageIdentity,
  normalizeSubject,
  type ParsedEmail,
} from "./bank-email-map.ts"
import type {
  EmailConnectionDeps,
  EmailSetupStore,
} from "./email-connection-use-cases.ts"
import { refundOperation } from "../../domain/finance/luna-email-evidence.ts"
import { readerOutcome, readWithModes, type ReaderOutcome, type Readings } from "./mailbox-readers.ts"
import { readLunaEmail } from "./luna-email-reader.ts"
import {
  transferIssuer,
  transferIssuers,
  readTransferNotice,
  noticeState,
  transferTarget,
} from "./transfer-notice.ts"

export type MailScope = "live" | "all" | "transfers"
type Receipt = Pick<
  StoredReading,
  "messageKey" | "senderBank" | "receivedAt" | "incomingTransfer"
>
type Pending = Receipt & {
  result: Extract<ReaderResult, { kind: "review" | "transfer" }>
}
export type Charge = Receipt & { parsed: ParsedEmail }

export async function readingStatus(
  store: MailboxReadingStore,
  mailbox: EmailMailbox,
  links: EmailBankLink[],
  lunaAvailable: boolean
): Promise<ReadingStatus> {
  return {
    permissionVersion: readingPermissionVersion(mailbox, links),
    mode: mailbox.readingMode ?? "rules",
    lunaContext: !!mailbox.lunaContextSince,
    lunaAvailable,
    externalTransfers: !!mailbox.transfersSince,
    issuers: transferIssuers.map((t) => t.name),
    ...(await store.pending(mailbox.userId, mailbox.id)),
  }
}

export function eligibleSubject(bank: string, raw: string) {
  const subject = normalizeSubject(raw).normalize("NFD").replace(/\p{M}/gu, "")
  const bicePayment =
    bank === "bice" && subject.startsWith("enviamos tu pago a ")
  if (
    /\b(?:claves?|tokens?|codigos? de seguridad|descuentos?|publicidad(?:es)?|promocion(?:es)?|simulacion(?:es)?|fraudes?)\b/.test(
      subject
    ) ||
    (!bicePayment && /\bofertas?\b/.test(subject))
  )
    return false
  if (bank === "bancochile")
    return /^(?:(?:aviso de |notificacion de )?(?:cargo en cuenta|compra con tarjeta|transferencia a terceros|transferencias de fondos a |(?:comprobante (?:de )?)?pago (?:de )?(?:tarjeta|linea|credito consumo))|.*\bpago\b.*(?:tarjeta|linea) de credito|(?:tarjeta|linea) de credito\b.*\bpago\b)/.test(
      subject
    )
  if (bank === "machbank")
    return /^(?:realizaste una transferencia a |tu compra con mach(?:bank)?\b|le pagaste a |recarga bip!qr con mach|realizaste un giro con tarjeta)/.test(
      subject
    )
  if (bank === "bice")
    return (
      bicePayment ||
      /^(?:hicimos la transferencia|confirmacion del pago de tarjeta de credito)/.test(
        subject
      )
    )
  return false
}

export function liveMailFilter(
  mailbox: EmailMailbox,
  links: EmailBankLink[],
  registry?: BankEmailRegistry
): MailFilter {
  const local = links.filter((l) => l.mailboxId === mailbox.id)
  return (message) => {
    const issuer = transferIssuer(message)
    if (issuer)
      return (
        local.some((l) => l.bankProvider === issuer.key) ||
        !!(
          local.length &&
          mailbox.transfersSince &&
          message.receivedAt >= mailbox.transfersSince
        )
      )
    const bank = routeEmail(message, registry)
    return (
      !!bank &&
      links.some((l) => l.bankProvider === bank.key) &&
      eligibleSubject(bank.key, message.subject)
    )
  }
}

export function readingPermissionVersion(
  mailbox: EmailMailbox,
  links: EmailBankLink[]
) {
  const ids = links
    .filter(
      (link) =>
        link.mailboxId === mailbox.id &&
        link.userId === mailbox.userId &&
        link.status === "active" &&
        link.bankId
    )
    .map((link) =>
      JSON.stringify([
        link.id,
        link.bankId,
        link.bankProvider,
        link.createdAt,
        link.sourceChangedAt,
      ])
    )
  return createHash("sha256")
    .update(
      JSON.stringify([
        mailbox.userId,
        mailbox.id,
        mailbox.emailProvider,
        mailbox.emailAddress,
        mailbox.readingMode ?? "rules",
        mailbox.lunaSince,
        mailbox.lunaContextSince ?? null,
        mailbox.transfersSince,
        ids.sort(),
      ])
    )
    .digest("hex")
}

export async function verifyPermission(
  deps: EmailConnectionDeps,
  expected: EmailMailbox,
  links: EmailBankLink[],
  currentLinks?: EmailBankLink[]
) {
  const current = await deps.mailboxes.findById(expected.id)
  const active = currentLinks ?? (await deps.links.listByMailbox(expected.id))
  if (
    !current ||
    current.status === "reauth_required" ||
    (expected.status === "active" && current.status !== "active") ||
    readingPermissionVersion(current, active) !==
      readingPermissionVersion(expected, links) ||
    (await deps.isPaused?.(expected.userId))
  )
    throw new EmailSetupStateError(
      "Cambió el permiso de lectura. Vuelve a abrir tus conexiones."
    )
}

export function noticeKey(
  message: Pick<BankEmailMessage, "id" | "internetMessageId">
) {
  return createHash("sha256").update(messageIdentity(message)).digest("hex")
}

function receipt(
  message: BankEmailMessage,
  senderBank: string,
  incomingTransfer: boolean
): Receipt {
  return {
    messageKey: noticeKey(message),
    ...(incomingTransfer && { incomingTransfer }),
    senderBank,
    receivedAt: message.receivedAt,
  }
}

function readRules(
  bank: BankEmailDefinition | null,
  message: BankEmailMessage,
  incoming: boolean
): ReaderResult {
  if (incoming) return readTransferNotice(message)
  if (!bank) return { kind: "skip" }
  const parsed = bank.parse(message)
  if (parsed.ok)
    return parsed.event.instrument
      ? { kind: "event", event: parsed.event }
      : { kind: "review", reason: "incomplete", issues: ["instrument"] }
  if (
    eligibleSubject(bank.key, message.subject) &&
    (parsed.reason === "sin_monto" || parsed.reason === "sin_instrumento")
  )
    return {
      kind: "review",
      reason: "incomplete",
      issues: [parsed.reason === "sin_monto" ? "amount" : "instrument"],
    }
  return { kind: "skip" }
}

export async function classifyNotice(
  deps: EmailConnectionDeps,
  message: BankEmailMessage,
  bank: BankEmailDefinition | null,
  issuer: ReturnType<typeof transferIssuer>,
  mode: ReadingMode,
  eligible: boolean,
  purpose: "ingest" | "retry" = "ingest",
  guard?: () => Promise<void>,
  includeContext = false,
  observe?: (readings: Readings) => void
): Promise<ReaderResult> {
  const body = financialFields(htmlToText(message.htmlBody))
  const state = noticeState(body)
  if (state === "rejected") return { kind: "skip" }
  if (!issuer && hasDiscountAmount(body))
    return { kind: "review", reason: "conflict", issues: ["discount"] }
  if (!issuer && state === "order")
    return { kind: "review", reason: "incomplete", issues: ["order"] }
  const read = await readWithModes(
    mode,
    () => readRules(bank, message, !!issuer),
    async () => {
      if (!eligible) return { kind: "skip" }
      if (!deps.luna) return { kind: "review", reason: "unavailable" }
      return readLunaEmail(
        deps.luna,
        message,
        issuer?.key ?? bank!.key,
        guard,
        includeContext
      )
    },
    purpose,
    observe
  )
  if (read.kind === "event" && refundOperation.test(body))
    return { kind: "review", reason: "conflict", issues: ["refund"] }
  if (read.kind === "event" && (issuer || !bank))
    return { kind: "review", reason: "conflict", issues: ["reader_kind"] }
  if (
    read.kind === "transfer" &&
    (!issuer || (state === "order" && read.transfer.state === "credit"))
  )
    return { kind: "review", reason: "conflict", issues: ["reader_kind"] }
  if (read.kind === "skip" && eligible)
    return { kind: "review", reason: "incomplete", issues: ["not_recognized"] }
  if (read.kind === "review" && !read.issues?.length) {
    const issue =
      read.reason === "conflict"
        ? "reader_conflict"
        : read.reason === "unavailable"
          ? "unavailable"
          : "not_recognized"
    return { ...read, issues: [issue] }
  }
  return read
}

export async function prepareReadings(
  deps: EmailConnectionDeps,
  mailbox: EmailMailbox,
  links: EmailBankLink[],
  messages: BankEmailMessage[],
  scope: MailScope
) {
  const local = links.filter((link) => link.mailboxId === mailbox.id)
  const batches = new Map<BankEmailDefinition, Charge[]>()
  const pending: Pending[] = []
  let discarded = 0
  const candidates = messages.flatMap((message) => {
    const bank = routeEmail(message, deps.registry)
    const issuer = transferIssuer(message)
    const linked = bank && local.some((l) => l.bankProvider === bank.key)
    const external =
      mailbox.transfersSince &&
      (scope !== "live" || message.receivedAt >= mailbox.transfersSince)
    if (
      issuer
        ? !local.length || (!linked && !external)
        : scope === "transfers" ||
          !bank ||
          !links.some((l) => l.bankProvider === bank.key)
    ) {
      discarded++
      return []
    }
    const eligible =
      !!issuer || (!!linked && eligibleSubject(bank!.key, message.subject))
    const mode =
      eligible &&
      mailbox.lunaSince &&
      (scope !== "live" || message.receivedAt >= mailbox.lunaSince)
        ? (mailbox.readingMode ?? "rules")
        : "rules"
    return [
      {
        message,
        bank,
        issuer,
        eligible,
        mode,
        record: receipt(message, issuer?.name ?? bank!.name, !!issuer),
      },
    ]
  })
  const known = await deps.store.readings?.known(
    mailbox.userId,
    mailbox.id,
    candidates.map((c) => c.record.messageKey),
    scope !== "live"
  )
  const unique = groupMailCopies(
    candidates.filter((c) => !known?.has(c.record.messageKey)),
    (c) => c.message
  )
  const todo = unique.flatMap(({ item, conflict }) => {
    if (!conflict) return [item]
    pending.push({
      ...item.record,
      result: { kind: "review", reason: "conflict", issues: ["copies"] },
    })
    return []
  })
  const readers =
    todo.some((c) => c.mode !== "rules") &&
    deps.lunaAvailable &&
    !(await deps.lunaAvailable())
      ? { ...deps, luna: undefined }
      : deps
  discarded += candidates.length - unique.length
  const version = readingPermissionVersion(mailbox, local)
  const counts = new Map<string, ReaderOutcome & { count: number }>()
  const count = (outcome: ReaderOutcome) => {
    const key = Object.values(outcome).join("|")
    const row = counts.get(key) ?? { ...outcome, count: 0 }
    counts.set(key, { ...row, count: row.count + 1 })
  }
  async function read(c: (typeof todo)[number]) {
    const includeContext =
      !!mailbox.lunaContextSince &&
      (scope !== "live" || c.message.receivedAt >= mailbox.lunaContextSince)
    const run = async () => {
      let readings: Readings | undefined
      const result = await classifyNotice(
        readers,
        c.message,
        c.bank,
        c.issuer,
        c.mode,
        c.eligible,
        "ingest",
        () => verifyPermission(deps, mailbox, local),
        includeContext,
        (read) => {
          readings = read
        }
      )
      if (c.eligible && readings) count(readerOutcome(c.mode, readings, result))
      return result
    }
    const pendingReads = readers.lunaReads
    if (!pendingReads || !readers.luna || c.mode === "rules") return run()
    const { from, subject, receivedAt, htmlBody } = c.message
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          version,
          includeContext,
          c.record.messageKey,
          from,
          subject,
          receivedAt,
          htmlBody,
        ])
      )
      .digest("hex")
    const existing = pendingReads.get(key)
    if (existing) return existing
    const reading = run()
    pendingReads.set(key, reading)
    try {
      return await reading
    } finally {
      pendingReads.delete(key)
    }
  }
  for (let i = 0; i < todo.length; i += 4) {
    const group = todo.slice(i, i + 4)
    if (group.some((c) => c.mode !== "rules"))
      await verifyPermission(deps, mailbox, local)
    const results = await Promise.all(group.map(read))
    for (const [index, read] of results.entries()) {
      const { record, bank } = group[index]
      if (read.kind === "review" || read.kind === "transfer") {
        pending.push({ ...record, result: read })
        continue
      }
      if (!bank) {
        discarded++
        continue
      }
      const batch = batches.get(bank) ?? []
      batch.push({
        ...record,
        parsed:
          read.kind === "event"
            ? { ok: true, event: read.event }
            : { ok: false, reason: "asunto_desconocido" },
      })
      batches.set(bank, batch)
    }
  }
  if (counts.size)
    try {
      deps.countReaders?.([...counts.values()])
    } catch {}
  return { batches, pending, discarded }
}

export async function pendingRecords(
  store: EmailSetupStore,
  links: EmailBankLink[],
  pending: Pending[]
): Promise<StoredReading[]> {
  const banks = new Set(
    pending.flatMap((p) =>
      p.result.kind === "transfer" ? [p.result.transfer.bank] : []
    )
  )
  const targets = await Promise.all(
    links
      .filter((l) => l.bankId && banks.has(l.bankProvider))
      .map(async (link) => ({
        link,
        accounts: (await store.listInstruments(link.bankId!)).accounts,
      }))
  )
  const verified = targets.length
    ? await store.transferAccounts?.(targets[0].link.userId)
    : undefined
  function details(transfer: TransferNotice) {
    const target = transferTarget(transfer, targets, verified)
    if (!target) return { reason: "unmatched" as const, issues: ["unmatched"] }
    return {
      reason: transfer.state,
      targetBank: transferIssuers.find((t) => t.key === transfer.bank)?.name,
      last4: transfer.ref.slice(-4),
      amount: transfer.amount.toDecimalString(),
      currency: transfer.amount.currency,
      date: transfer.date,
    }
  }
  return pending.map(({ result, ...r }) => ({
    ...r,
    ...(result.kind === "transfer"
      ? details(result.transfer)
      : { reason: result.reason, issues: result.issues }),
  }))
}
