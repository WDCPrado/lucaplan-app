import type {
  ReadingChange,
  ReadingHistory,
} from "../../../../lib/mailbox-reading-schemas.ts"
import {
  EmailReauthRequiredError,
  EmailSetupStateError,
  type EmailMailbox,
  type MailFilter,
  type NoticeCandidate,
  type EmailBankLink,
} from "../../domain/finance/email-connection.domain.ts"
import type { ReadingPreference } from "../../domain/finance/mailbox-reading.ts"
import {
  assertReading,
  requireMailbox,
  importMailboxMessages,
  type EmailConnectionDeps,
} from "./email-connection-use-cases.ts"
import { noticeSenders, transferIssuer } from "./transfer-notice.ts"
import {
  eligibleSubject,
  readingPermissionVersion,
  verifyPermission,
} from "./mailbox-intake.ts"
import { historyBoundary, historyMonths } from "../../../shared/mail-history.ts"
import { routeEmail } from "./bank-email-registry.ts"

export function preference(mailbox: EmailMailbox): ReadingPreference {
  return {
    readingMode: mailbox.readingMode ?? "rules",
    lunaSince: mailbox.lunaSince ?? null,
    lunaContextSince: mailbox.lunaContextSince ?? null,
    transfersSince: mailbox.transfersSince ?? null,
  }
}

function requireStore(deps: EmailConnectionDeps) {
  if (!deps.store.readings)
    throw new EmailSetupStateError("No está disponible la revisión de avisos.")
  return deps.store.readings
}

export async function requireLuna(deps: EmailConnectionDeps) {
  if (!(await lunaAvailable(deps)))
    throw new EmailSetupStateError(
      "Luna no está disponible. Elige solo reglas o vuelve a intentarlo más tarde."
    )
}

export async function lunaAvailable(deps: EmailConnectionDeps) {
  return !!deps.luna && !!(await deps.lunaAvailable?.())
}

export function lunaEnabled(mailbox: EmailMailbox) {
  return !!mailbox.lunaSince && (mailbox.readingMode ?? "rules") !== "rules"
}

export async function changeMailboxReading(
  deps: EmailConnectionDeps,
  userId: string,
  input: ReadingChange,
  now = new Date()
) {
  const mailbox = await requireMailbox(deps, userId, input.mailboxId)
  const store = requireStore(deps)
  if ("dismissId" in input) {
    const dismiss = async (current = deps.store) => {
      const active = await requireMailbox(deps, userId, mailbox.id)
      const links = await deps.links.listByMailbox(active.id)
      if (readingPermissionVersion(active, links) !== input.permissionVersion)
        throw new EmailSetupStateError(
          "El permiso cambió. Vuelve a consultar los avisos."
        )
      await verifyPermission(deps, active, links)
      await requireStore({ ...deps, store: current }).dismiss(
        userId,
        mailbox.id,
        input.dismissId,
        input.revision
      )
    }
    if (deps.withBankLock) await deps.withBankLock(userId, dismiss)
    else await dismiss()
    return { ok: true }
  }
  const current = preference(mailbox)
  const mode = input.mode ?? current.readingMode
  const external = input.externalTransfers ?? !!current.transfersSince
  if (input.lunaContext && mode === "rules")
    throw new EmailSetupStateError(
      "Activa Luna antes de compartir un fragmento del aviso."
    )
  const context =
    mode !== "rules" && (input.lunaContext ?? !!current.lunaContextSince)
  const enablingLuna =
    mode !== "rules" &&
    (mode !== current.readingMode ||
      !current.lunaSince ||
      (context && !current.lunaContextSince))
  if (enablingLuna || (external && !current.transfersSince)) {
    await assertReading(deps, userId)
    if (mailbox.status === "reauth_required")
      throw new EmailReauthRequiredError()
    if (
      !(await deps.links.listByMailbox(mailbox.id)).some(
        (link) =>
          link.userId === userId &&
          link.mailboxId === mailbox.id &&
          link.status === "active" &&
          link.bankId
      )
    )
      throw new EmailSetupStateError(
        "Vincula un banco antes de activar la lectura."
      )
    if (enablingLuna) await requireLuna(deps)
  }
  const updated: ReadingPreference = {
    readingMode: mode,
    lunaSince: mode === "rules" ? null : (current.lunaSince ?? now),
    lunaContextSince: context ? (current.lunaContextSince ?? now) : null,
    transfersSince: external ? (current.transfersSince ?? now) : null,
  }
  await store.change(userId, mailbox.id, current, updated)
  return { ok: true }
}

export function historyRange(input: ReadingHistory, now: Date) {
  const anchor = new Date(input.until)
  const offset = input.monthOffset
  const calendar = !!input.sinceMonth
  if (
    !Number.isFinite(anchor.getTime()) ||
    anchor.getTime() > now.getTime() + 60_000 ||
    now.getTime() - anchor.getTime() > 86_400_000 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > (now.getUTCFullYear() - 1970 + 1) * 12 ||
    (input.scope === "transfers" && (calendar || offset >= 12))
  )
    throw new EmailSetupStateError(
      "Vuelve a elegir el período para recuperar los avisos."
    )
  const since = historyBoundary(anchor, offset + 1, calendar)
  const until = historyBoundary(anchor, offset, calendar)
  if (
    since.getTime() < 0 ||
    (input.sinceMonth && offset >= historyMonths(anchor, input.sinceMonth))
  )
    throw new EmailSetupStateError(
      "Elige un mes dentro del período seleccionado."
    )
  return { since, until }
}

async function authorizedHistory(
  deps: EmailConnectionDeps,
  userId: string,
  input: ReadingHistory,
  now = new Date()
) {
  const mailbox = await requireMailbox(deps, userId, input.mailboxId)
  await assertReading(deps, userId)
  requireStore(deps)
  if (mailbox.status === "reauth_required") throw new EmailReauthRequiredError()
  const { since, until } = historyRange(input, now)
  const prefs = preference(mailbox)
  if (
    input.mode !== prefs.readingMode ||
    input.externalTransfers !== !!prefs.transfersSince ||
    (input.useLuna && input.mode === "rules") ||
    (!input.useLuna && input.mode === "luna") ||
    (input.scope === "transfers" && !prefs.transfersSince) ||
    (input.mode !== "rules" && !prefs.lunaSince)
  )
    throw new EmailSetupStateError(
      "Cambió el permiso de lectura. Revisa la configuración del correo."
    )
  if (input.mode === "luna") await requireLuna(deps)
  const links = (await deps.links.listByMailbox(mailbox.id)).filter(
    (link) =>
      link.userId === userId &&
      link.mailboxId === mailbox.id &&
      link.bankId &&
      link.status === "active"
  )
  if (!links.length)
    throw new EmailSetupStateError("Conecta primero un banco a este correo.")
  if (input.permissionVersion !== readingPermissionVersion(mailbox, links))
    throw new EmailSetupStateError(
      "Cambiaron los bancos o el permiso de lectura. Vuelve a confirmar la búsqueda."
    )
  return { mailbox, links, since, until }
}

function historyQuery(
  deps: EmailConnectionDeps,
  mailbox: EmailMailbox,
  links: EmailBankLink[],
  since: Date,
  until: Date,
  scope: ReadingHistory["scope"]
) {
  const senders = noticeSenders(links, !!mailbox.transfersSince, deps.registry)
  const accepts: MailFilter = (message) => {
    if (!(message.receivedAt >= since && message.receivedAt < until))
      return false
    const issuer = transferIssuer(message)
    if (issuer)
      return (
        !!mailbox.transfersSince ||
        links.some((l) => l.bankProvider === issuer.key)
      )
    if (scope === "transfers") return false
    const bank = routeEmail(message, deps.registry)
    return (
      !!bank &&
      links.some((l) => l.bankProvider === bank.key) &&
      eligibleSubject(bank.key, message.subject)
    )
  }
  return {
    senders,
    accepts,
    guard: () => verifyPermission(deps, mailbox, links),
  }
}

export async function listHistoryCandidates(
  deps: EmailConnectionDeps,
  mailbox: EmailMailbox,
  links: EmailBankLink[],
  since: Date,
  until: Date
): Promise<NoticeCandidate[]> {
  if (!deps.mail.listNoticeCandidates) {
    const messages = await listHistoryMessages(
      deps,
      mailbox,
      links,
      since,
      until,
      "all"
    )
    return messages.map((message) => ({
      header: message,
      read: async () => message,
    }))
  }
  const { senders, accepts, guard } = historyQuery(
    deps,
    mailbox,
    links,
    since,
    until,
    "all"
  )
  const candidates = await deps.mail.listNoticeCandidates(
    mailbox.id,
    since,
    until,
    senders,
    accepts,
    guard
  )
  await guard()
  return candidates.filter(({ header }) => accepts(header))
}

export async function listHistoryMessages(
  deps: EmailConnectionDeps,
  mailbox: EmailMailbox,
  links: EmailBankLink[],
  since: Date,
  until: Date,
  scope: ReadingHistory["scope"]
) {
  if (!deps.mail.listTransferMessages)
    throw new EmailSetupStateError(
      "Este correo no permite consultar avisos anteriores."
    )
  const { senders, accepts, guard } = historyQuery(
    deps,
    mailbox,
    links,
    since,
    until,
    scope
  )
  const messages = (
    await deps.mail.listTransferMessages(
      mailbox.id,
      since,
      until,
      senders,
      accepts,
      guard
    )
  ).filter(accepts)
  await guard()
  return messages
}

export async function readMailboxHistory(
  deps: EmailConnectionDeps,
  userId: string,
  input: ReadingHistory,
  now = new Date()
) {
  const { mailbox, links, since, until } = await authorizedHistory(
    deps,
    userId,
    input,
    now
  )
  const messages = await listHistoryMessages(
    deps,
    mailbox,
    links,
    since,
    until,
    input.scope
  )
  const readers =
    input.useLuna || input.mode === "rules"
      ? deps
      : { ...deps, luna: undefined, lunaAvailable: async () => false }
  const result = await importMailboxMessages(
    readers,
    mailbox,
    links,
    messages,
    now,
    input.scope
  )
  return {
    examined: messages.length,
    pending: result.pending,
    created: result.created.length,
    skipped: result.skipped + result.discarded,
  }
}

type HistoryJob = {
  result: ReturnType<typeof readMailboxHistory>
  finished: boolean
  expiry?: ReturnType<typeof setTimeout>
}
export type HistoryJobs = Map<string, Map<string, HistoryJob>>

export async function pollMailboxHistory(
  deps: EmailConnectionDeps,
  userId: string,
  input: ReadingHistory,
  jobs: HistoryJobs,
  waitMs: number,
  now = new Date(),
  keepAlive?: (done: Promise<void>) => void
) {
  const key = JSON.stringify(input)
  const searches = jobs.get(userId) ?? new Map<string, HistoryJob>()
  const current = searches.get(key)
  if (!current && [...searches.values()].some((search) => !search.finished))
    throw new EmailSetupStateError("Ya hay una búsqueda de avisos en curso.")
  const job: HistoryJob = current ?? {
    result: readMailboxHistory(deps, userId, input, now),
    finished: false,
  }
  const forget = () => {
    clearTimeout(job.expiry)
    if (searches.get(key) !== job) return
    searches.delete(key)
    if (!searches.size && jobs.get(userId) === searches) jobs.delete(userId)
  }
  if (current) {
    await authorizedHistory(deps, userId, input, now)
  } else {
    jobs.set(userId, searches)
    searches.set(key, job)
    const ttl = new Date(input.until).getTime() + 86_400_000 - now.getTime()
    job.expiry = setTimeout(forget, ttl).unref()
    const finish = () => {
      job.finished = true
    }
    const done = job.result.then(finish, forget)
    keepAlive?.(done)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<{ working: true }>((resolve) => {
    timer = setTimeout(() => resolve({ working: true }), waitMs)
  })
  try {
    const result = await Promise.race([job.result, timeout])
    if (!("working" in result)) forget()
    return result
  } finally {
    clearTimeout(timer)
  }
}
