import type { NoticeReview } from "../../../../lib/mailbox-reading-schemas.ts"
import {
  EmailConnectionNotFoundError,
  EmailReauthRequiredError,
  EmailSetupStateError,
  type EmailBankLink,
  type EmailMailbox,
  type MailFilter,
} from "../../domain/finance/email-connection.domain.ts"
import type {
  PendingReading,
  ReaderResult,
} from "../../domain/finance/mailbox-reading.ts"
import type {
  NoticeAccount,
  NoticeReviewDetails,
} from "../../domain/finance/notice-review.ts"
import { Money } from "../../domain/finance/money.ts"
import { groupMailCopies } from "./bank-email-map.ts"
import { bankByKey, routeEmail } from "./bank-email-registry.ts"
import {
  assertReading,
  requireMailbox,
  resolveEventTarget,
  type EmailConnectionDeps,
  type EmailSetupStore,
} from "./email-connection-use-cases.ts"
import {
  classifyNotice,
  eligibleSubject,
  noticeKey,
  readingPermissionVersion,
  verifyPermission,
} from "./mailbox-intake.ts"
import { lunaEnabled, requireLuna } from "./mailbox-reading-use-cases.ts"
import {
  transferIssuer,
  transferIssuers,
  transferTarget,
} from "./transfer-notice.ts"

function changed() {
  return new EmailSetupStateError(
    "El aviso o los permisos cambiaron. Vuelve a abrir la revisión."
  )
}

async function selection(
  deps: EmailConnectionDeps,
  userId: string,
  input: NoticeReview
) {
  const mailbox = await requireMailbox(deps, userId, input.mailboxId)
  await assertReading(deps, userId)
  if (mailbox.status === "reauth_required") throw new EmailReauthRequiredError()
  const links = (await deps.links.listByMailbox(mailbox.id)).filter(
    (link) =>
      link.userId === userId &&
      link.mailboxId === mailbox.id &&
      link.status === "active" &&
      link.bankId
  )
  if (
    !links.length ||
    readingPermissionVersion(mailbox, links) !== input.permissionVersion
  )
    throw changed()
  const notice = await deps.store.readings?.getPending?.(
    userId,
    mailbox.id,
    input.noticeId
  )
  if (!notice || notice.reason === "processed")
    throw new EmailConnectionNotFoundError(
      "Este aviso ya no está pendiente en el correo seleccionado."
    )
  if (notice.revision !== input.revision) throw changed()
  return { mailbox, links, notice }
}

async function linkedAccounts(
  deps: EmailConnectionDeps,
  links: EmailBankLink[]
) {
  const sources = await Promise.all(
    links.map(async (link) => ({
      link,
      bank: bankByKey(link.bankProvider, deps.registry),
      ...(await deps.store.listInstruments(link.bankId!, link.userId)),
    }))
  )
  const accounts: NoticeAccount[] = []
  for (const source of sources) {
    for (const account of source.accounts) {
      const type = account.accountType
      if (type !== "checking" && type !== "credit_card") continue
      const last4 = (
        type === "credit_card" ? account.cardLast4 : account.externalRef
      )?.slice(-4)
      if (!last4 || !/^\d{4}$/.test(last4)) continue
      const currencies =
        type === "credit_card"
          ? source.buckets
              .filter(
                (b) =>
                  b.accountId === account.id &&
                  (b.kind === "credit_national" ||
                    b.kind === "credit_international")
              )
              .map((b) => b.currency)
          : [account.currency]
      for (const currency of new Set(currencies))
        accounts.push({
          id: account.id,
          last4,
          bank: source.bank.name,
          currency,
          type,
        })
    }
  }
  return { accounts, sources }
}

async function correctNotice(
  deps: EmailConnectionDeps,
  userId: string,
  input: Extract<NoticeReview, { action: "correct" }>
) {
  const { mailbox, links, notice } = await selection(deps, userId, input)
  const { accounts } = await linkedAccounts(deps, links)
  const account = accounts.find(
    (a) => a.id === input.accountId && a.currency === input.currency
  )
  if (
    !account ||
    ((notice.reason === "credit" || notice.reason === "order") &&
      account.type !== "checking")
  )
    throw new EmailSetupStateError(
      "Elige una cuenta vinculada a este correo y en la moneda del aviso."
    )
  if (!deps.store.readings?.correct) throw changed()
  await verifyPermission(deps, mailbox, links)
  await deps.store.readings.correct(
    userId,
    mailbox.id,
    notice.id,
    input.revision,
    {
      correctedAccountId: account.id,
      targetBank: account.bank,
      last4: account.last4,
      amount: Money.of(input.amount, account.currency).toDecimalString(),
      currency: account.currency,
      date: new Date(input.date),
    }
  )
  return { ok: true } as const
}

async function reread(
  deps: EmailConnectionDeps,
  mailbox: EmailMailbox,
  links: EmailBankLink[],
  notice: PendingReading,
  input: Extract<NoticeReview, { action: "retry" | "inspect" }>,
  onLunaRequest?: () => void
): Promise<ReaderResult> {
  const retry = input.action === "retry"
  const issuer = transferIssuers.find((bank) => bank.name === notice.senderBank)
  const linked = links.some((l) => l.bankProvider === issuer?.key)
  if (!issuer || (!linked && !mailbox.transfersSince))
    throw new EmailSetupStateError(
      "Activa los avisos de otros bancos en este correo antes de volver a leerlos."
    )
  const mode = mailbox.readingMode ?? "rules"
  if (retry) {
    if (!lunaEnabled(mailbox))
      throw new EmailSetupStateError(
        "Activa Luna en este correo y guarda los permisos antes de reintentar."
      )
    await requireLuna(deps)
  }
  const accepts: MailFilter = (message) => {
    if (
      !message.id ||
      +message.receivedAt !== +notice.receivedAt ||
      noticeKey({
        id: message.id,
        internetMessageId: message.internetMessageId ?? null,
      }) !== notice.messageKey ||
      !issuer.senders.includes(message.from.trim().toLowerCase())
    )
      return false
    const transfer = transferIssuer(message)
    return transfer
      ? transfer.key === issuer.key
      : linked && eligibleSubject(issuer.key, message.subject)
  }
  const guard = () => verifyPermission(deps, mailbox, links)
  await guard()
  let messages
  try {
    messages = await deps.mail.listTransferMessages?.(
      mailbox.id,
      notice.receivedAt,
      new Date(+notice.receivedAt + 1000),
      issuer.senders,
      accepts,
      guard
    )
  } catch (error) {
    if (
      error instanceof EmailReauthRequiredError ||
      error instanceof EmailSetupStateError
    )
      throw error
    await guard()
    return { kind: "review", reason: "incomplete", issues: ["provider"] }
  }
  await guard()
  const [copy] = groupMailCopies((messages ?? []).filter(accepts), (m) => m)
  if (!copy)
    return { kind: "review", reason: "incomplete", issues: ["not_found"] }
  if (copy.conflict)
    return { kind: "review", reason: "conflict", issues: ["copies"] }
  if (retry) {
    await selection(deps, mailbox.userId, input)
    await guard()
  }
  const message = copy.item
  return classifyNotice(
    deps,
    message,
    routeEmail(message, deps.registry),
    transferIssuer(message),
    retry ? mode : "rules",
    true,
    retry ? "retry" : "ingest",
    retry
      ? async () => {
          await guard()
          await selection(deps, mailbox.userId, input)
          onLunaRequest?.()
        }
      : guard,
    retry && !!mailbox.lunaContextSince
  )
}

export async function reviewMailboxNotice(
  deps: EmailConnectionDeps,
  userId: string,
  input: NoticeReview,
  onLunaRequest?: () => void
): Promise<NoticeReviewDetails | { ok: true }> {
  if (input.action === "correct") {
    const save = (store: EmailSetupStore = deps.store) =>
      correctNotice({ ...deps, store }, userId, input)
    return deps.withBankLock ? deps.withBankLock(userId, save) : save()
  }
  const { mailbox, links, notice } = await selection(deps, userId, input)
  const { accounts, sources } = await linkedAccounts(deps, links)
  const correctedAccountId =
    accounts.find((a) => a.id === notice.correctedAccountId)?.id ?? null
  const details: NoticeReviewDetails = {
    accounts:
      notice.reason === "order" || notice.reason === "credit"
        ? accounts.filter((a) => a.type === "checking")
        : accounts,
    correctedAccountId,
    readingSource: "saved",
    previousIssues: notice.issues ?? [],
    issues: notice.correctedAccountId ? ["corrected"] : (notice.issues ?? []),
    suggestion: null,
  }
  if (
    input.action === "inspect" &&
    (notice.correctedAccountId ||
      details.issues.some(
        (issue) => issue === "copies" || issue === "duplicate"
      ) ||
      notice.reason === "order" ||
      notice.reason === "credit")
  ) {
    if (!details.issues.length) details.issues = [notice.reason]
    await verifyPermission(deps, mailbox, links)
    return details
  }
  const read = await reread(deps, mailbox, links, notice, input, onLunaRequest)
  details.readingSource = input.action === "retry" ? "luna" : "rules"
  if (read.kind === "review" || read.kind === "skip") {
    details.issues =
      read.kind === "review" && read.issues?.length
        ? read.issues
        : ["not_recognized"]
  } else {
    const data = read.kind === "transfer" ? read.transfer : read.event
    let accountId: string | null = null
    if (read.kind === "transfer") {
      const target = transferTarget(
        read.transfer,
        sources,
        await deps.store.transferAccounts?.(userId)
      )
      accountId = target?.account.id ?? null
    } else {
      const targets = sources
        .filter((s) => s.bank.name === notice.senderBank)
        .flatMap(
          (s) => resolveEventTarget(read.event, s.accounts, s.buckets) ?? []
        )
      if (targets.length === 1) accountId = targets[0].accountId
    }
    const kind =
      read.kind === "transfer" ? read.transfer.state : read.event.kind
    const matched = details.accounts.find(
      (a) => a.id === accountId && a.currency === data.amount.currency
    )
    if (notice.reason === "order" && kind !== "order") {
      details.issues = ["order"]
    } else {
      details.suggestion = {
        kind,
        accountId: matched?.id ?? null,
        currency: data.amount.currency,
        date: data.date.toISOString().slice(0, 10),
        amount: data.amount.toMajor(),
      }
      details.issues = matched ? [] : ["unmatched"]
      if (
        input.action === "inspect" &&
        (notice.reason === "conflict" || notice.reason === "incomplete")
      )
        details.issues.push(
          notice.reason === "conflict"
            ? "previous_conflict"
            : read.kind === "transfer" && read.ignoredBankText
              ? "bank_text"
              : "previous_incomplete"
        )
      if (kind === "order" || kind === "credit") details.issues.push(kind)
    }
  }
  await selection(deps, userId, input)
  return details
}
