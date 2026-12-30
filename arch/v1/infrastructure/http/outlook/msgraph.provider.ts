import { prisma } from "../../database/prisma/client.ts"
import {
  EmailConnectionNotFoundError,
  EmailDeltaExpiredError,
  type BankEmailMessage,
  type BankMailProvider,
  type MailFilter,
  type MailReadGuard,
  type NoticeCandidate,
} from "../../../domain/finance/email-connection.domain.ts"
import {
  decryptSecret,
  deriveVerifier,
  encryptSecret,
  EMAIL_PURPOSE,
} from "../../crypto/secret-crypto.ts"
import { outlookConfig, refreshTokens } from "./outlook-oauth.ts"

const GRAPH = "https://graph.microsoft.com/v1.0"
const MESSAGE_SELECT = "id,subject,from,receivedDateTime,internetMessageId,body"
const METADATA_SELECT = "id,subject,from,receivedDateTime,parentFolderId,isDraft,internetMessageId"
const PARALLEL_READS = 4
const PAGE_SIZE = 50
const MAX_PAGES = 40
const GRAPH_TIMEOUT_MS = 30_000
const SUBSCRIPTION_LIFETIME_MS = 2 * 24 * 60 * 60 * 1000

export function graphClientState(mailboxId: string): string {
  return deriveVerifier(`${EMAIL_PURPOSE}:client-state`, mailboxId)
}


type Authorization = { refreshTokenEnc: string; refreshTokenIv: string }
const tokenCache = new Map<string, { token: string; expiresAt: number; iv: string }>()
const refreshing = new Map<string, Promise<string>>()

async function accessTokenFor(mailboxId: string): Promise<string> {
  const row = await prisma.emailMailbox.findUnique({
    where: { id: mailboxId, emailProvider: "outlook" },
    select: { refreshTokenEnc: true, refreshTokenIv: true },
  })
  if (!row) throw new EmailConnectionNotFoundError()
  const cached = tokenCache.get(mailboxId)
  if (cached && cached.iv === row.refreshTokenIv && cached.expiresAt - Date.now() > 60_000)
    return cached.token
  const key = `${mailboxId}:${row.refreshTokenIv}`
  const pending = refreshing.get(key)
  if (pending) return pending
  const renewal = renew(mailboxId, row).finally(() => refreshing.delete(key))
  refreshing.set(key, renewal)
  return renewal
}

async function renew(mailboxId: string, row: Authorization): Promise<string> {
  const refreshToken = decryptSecret(
    row.refreshTokenEnc,
    row.refreshTokenIv,
    EMAIL_PURPOSE
  )
  const tokens = await refreshTokens(await outlookConfig(), refreshToken)
  const where = { id: mailboxId, emailProvider: "outlook", refreshTokenEnc: row.refreshTokenEnc }
  let authorizationIv = row.refreshTokenIv
  if (tokens.refreshToken && tokens.refreshToken !== refreshToken) {
    const { enc, iv } = encryptSecret(tokens.refreshToken, EMAIL_PURPOSE)
    await prisma.emailMailbox.update({
      where,
      data: { refreshTokenEnc: enc, refreshTokenIv: iv },
    })
    authorizationIv = iv
  } else if (!(await prisma.emailMailbox.findUnique({ where, select: { id: true } }))) {
    throw new EmailConnectionNotFoundError()
  }
  tokenCache.set(mailboxId, {
    iv: authorizationIv,
    token: tokens.accessToken,
    expiresAt: tokens.expiresAt.getTime(),
  })
  return tokens.accessToken
}

async function graphFetch(
  mailboxId: string,
  url: string,
  init: RequestInit = {},
  retried = false
): Promise<Response> {
  const token = await accessTokenFor(mailboxId)
  const res = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${token}`,
      prefer: 'outlook.body-content-type="html"',
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  })
  if (res.status === 401 && !retried) {
    tokenCache.delete(mailboxId)
    return graphFetch(mailboxId, url, init, true)
  }
  return res
}

async function graphJson<T>(
  mailboxId: string,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await graphFetch(mailboxId, url, init)
  if (!res.ok) {
    throw new Error(`Microsoft Graph respondió ${res.status}`)
  }
  return (await res.json()) as T
}


type GraphMessage = {
  id: string
  subject?: string
  internetMessageId?: string
  receivedDateTime?: string
  from?: { emailAddress?: { address?: string } }
  body?: { content?: string }
  parentFolderId?: string
  isDraft?: boolean
  "@removed"?: { reason: string }
}

function toBankEmailMessage(m: GraphMessage): BankEmailMessage {
  return {
    id: m.id,
    internetMessageId: m.internetMessageId ?? null,
    from: m.from?.emailAddress?.address ?? "",
    subject: m.subject ?? "",
    receivedAt: m.receivedDateTime ? new Date(m.receivedDateTime) : new Date(0),
    htmlBody: m.body?.content ?? "",
  }
}

type GraphPage = {
  value: GraphMessage[]
  "@odata.nextLink"?: string
  "@odata.deltaLink"?: string
}

function receivedBetween(since: Date, until?: Date): string {
  const from = `receivedDateTime ge ${since.toISOString()}`
  return until ? `${from} and receivedDateTime le ${until.toISOString()}` : from
}

function fromAnyOf(senders?: string[]): string {
  if (!senders?.length) return ""
  const each = senders.map(
    (s) => `from/emailAddress/address eq '${s.replace(/'/g, "''")}'`
  )
  return `(${each.join(" or ")})`
}

async function latestFromSender(
  mailboxId: string,
  sender: string,
  since: Date,
  until: Date
): Promise<Date | null> {
  const query = (ordered: boolean) => {
    const url = new URL(`${GRAPH}/me/mailFolders/inbox/messages`)
    url.searchParams.set(
      "$filter",
      `from/emailAddress/address eq '${sender.replace(/'/g, "''")}' and ${receivedBetween(since, until)}`
    )
    url.searchParams.set("$select", "receivedDateTime")
    url.searchParams.set("$top", ordered ? "1" : String(PAGE_SIZE))
    if (ordered) url.searchParams.set("$orderby", "receivedDateTime desc")
    return url.toString()
  }
  const newestOf = (page: GraphPage) => {
    const times = page.value
      .map((m) => (m.receivedDateTime ? Date.parse(m.receivedDateTime) : NaN))
      .filter((t) => Number.isFinite(t))
    return times.length ? new Date(Math.max(...times)) : null
  }
  try {
    return newestOf(await graphJson<GraphPage>(mailboxId, query(true)))
  } catch (e) {
    if (!(e instanceof Error) || !e.message.includes("respondió 400")) throw e
    return newestOf(await graphJson<GraphPage>(mailboxId, query(false)))
  }
}


async function readMessage(mailboxId: string, messageId: string, select: string, scope: "mailbox" | "inbox" = "mailbox") {
  const resource = scope === "inbox" ? "me/mailFolders/inbox/messages" : "me/messages"
  const url = new URL(`${GRAPH}/${resource}/${encodeURIComponent(messageId)}`)
  url.searchParams.set("$select", select)
  const res = await graphFetch(mailboxId, url.toString())
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Microsoft Graph respondió ${res.status} al leer un mensaje`)
  const message = await res.json() as GraphMessage
  return message.id === messageId ? message : null
}

async function readAcceptedMessage(mailboxId: string, metadata: GraphMessage, accepts: MailFilter) {
  const candidate = toBankEmailMessage(metadata)
  if (metadata.isDraft || !metadata.receivedDateTime || !Number.isFinite(+candidate.receivedAt) || !accepts(candidate)) return null
  const raw = await readMessage(mailboxId, metadata.id, `${MESSAGE_SELECT},isDraft`, "inbox")
  if (!raw || raw.isDraft || raw.from?.emailAddress?.address !== metadata.from?.emailAddress?.address ||
    raw.subject !== metadata.subject || raw.receivedDateTime !== metadata.receivedDateTime) return null
  const message = toBankEmailMessage(raw)
  return accepts(message) ? message : null
}

async function excludedFolders(mailboxId: string, guard?: () => Promise<void>) {
  type Folder = { id: string; childFolderCount?: number }
  const excluded = new Set<string>()
  const pending: Folder[] = []
  for (const name of ["deleteditems", "junkemail", "drafts"]) {
    await guard?.()
    const res = await graphFetch(mailboxId, `${GRAPH}/me/mailFolders/${name}?$select=id,childFolderCount`)
    if (res.status === 404) continue
    if (!res.ok) throw new Error(`Microsoft Graph respondió ${res.status}`)
    pending.push(await res.json() as Folder)
  }
  for (const folder of pending) {
    if (!folder.id) throw new Error("Graph no entregó el identificador de la carpeta")
    if (excluded.has(folder.id)) continue
    excluded.add(folder.id)
    if (!folder.childFolderCount) continue
    let url: string | undefined = `${GRAPH}/me/mailFolders/${encodeURIComponent(folder.id)}/childFolders?$select=id,childFolderCount&$top=100&includeHiddenFolders=true`
    const pages = new Set<string>()
    while (url) {
      if (pages.has(url)) throw new Error("Graph repitió una página de carpetas")
      pages.add(url)
      await guard?.()
      const data: { value: Folder[]; "@odata.nextLink"?: string } = await graphJson(mailboxId, url)
      pending.push(...data.value)
      url = data["@odata.nextLink"]
    }
  }
  return excluded
}


function sameNotice(metadata: GraphMessage, current: GraphMessage) {
  return current.id === metadata.id && current.internetMessageId === metadata.internetMessageId &&
    current.from?.emailAddress?.address === metadata.from?.emailAddress?.address &&
    current.subject === metadata.subject && current.receivedDateTime === metadata.receivedDateTime
}

async function readNotice(mailboxId: string, meta: GraphMessage, matches: (raw: GraphMessage) => boolean) {
  const raw = await readMessage(mailboxId, meta.id, `${MESSAGE_SELECT},parentFolderId,isDraft`)
  if (!raw || !matches(raw) || !sameNotice(meta, raw)) return null
  return toBankEmailMessage(raw)
}

async function* noticePages(mailboxId: string, since: Date, until: Date, senders: string[], accepts: MailFilter, guard?: MailReadGuard) {
  const allowed = new Set(senders.map(sender => sender.trim().toLowerCase()).filter(Boolean))
  if (!allowed.size) return
  const excluded = await excludedFolders(mailboxId, guard)
  const first = new URL(`${GRAPH}/me/messages`)
  first.searchParams.set("$filter", `${fromAnyOf([...allowed])} and receivedDateTime ge ${since.toISOString()} and receivedDateTime lt ${until.toISOString()} and isDraft eq false`)
  first.searchParams.set("$select", METADATA_SELECT)
  first.searchParams.set("$top", String(PAGE_SIZE))
  const matches = (raw: GraphMessage) => {
    if (!raw.id || raw["@removed"] || raw.isDraft || !raw.parentFolderId || excluded.has(raw.parentFolderId)) return false
    const message = toBankEmailMessage(raw)
    return Boolean(raw.receivedDateTime) && allowed.has(message.from.trim().toLowerCase()) &&
      Number.isFinite(+message.receivedAt) && message.receivedAt >= since && message.receivedAt < until &&
      accepts({ id: message.id, internetMessageId: message.internetMessageId, from: message.from, subject: message.subject, receivedAt: message.receivedAt })
  }
  const seen = new Set<string>()
  const pages = new Set<string>()
  let url: string | undefined = first.toString()
  while (url) {
    if (pages.has(url)) throw new Error("Graph repitió una página de mensajes")
    pages.add(url)
    await guard?.()
    const data: GraphPage = await graphJson(mailboxId, url)
    const candidates = data.value.filter(message => {
      if (seen.has(message.id)) return false
      seen.add(message.id)
      return matches(message)
    })
    yield { candidates, matches }
    url = data["@odata.nextLink"]
  }
}

export const msgraphMailProvider: BankMailProvider = {
  async listNoticeCandidates(mailboxId, since, until, senders, accepts, guard) {
    const candidates: NoticeCandidate[] = []
    const slots = Array.from({ length: PARALLEL_READS }, () => Promise.resolve())
    let nextSlot = 0
    for await (const page of noticePages(mailboxId, since, until, senders, accepts, guard)) {
      for (const meta of page.candidates) {
        const message = toBankEmailMessage(meta)
        candidates.push({
          header: {
            id: message.id,
            internetMessageId: message.internetMessageId,
            receivedAt: message.receivedAt,
            from: message.from,
            subject: message.subject,
          },
          read() {
            const slot = nextSlot++ % PARALLEL_READS
            const reading = slots[slot].then(async () => {
              await guard?.()
              const current = await readMessage(mailboxId, meta.id, METADATA_SELECT)
              if (!current || !page.matches(current) || !sameNotice(meta, current)) return null
              await guard?.()
              const message = await readNotice(mailboxId, meta, page.matches)
              await guard?.()
              return message
            })
            slots[slot] = reading.then(() => {}, () => {})
            return reading
          },
        })
      }
    }
    return candidates
  },
  async listTransferMessages(mailboxId, since, until, senders, accepts, guard) {
    const messages: BankEmailMessage[] = []
    for await (const { candidates, matches } of noticePages(mailboxId, since, until, senders, accepts, guard)) {
      for (let i = 0; i < candidates.length; i += PARALLEL_READS) {
        await guard?.()
        const batch = await Promise.all(candidates.slice(i, i + PARALLEL_READS).map(meta => readNotice(mailboxId, meta, matches)))
        for (const message of batch) if (message) messages.push(message)
      }
    }
    return messages
  },
  async listMessagesSince(mailboxId, since, until, senders, _onProgress, accepts, guard) {
    const first = new URL(`${GRAPH}/me/mailFolders/inbox/messages`)
    first.searchParams.set(
      "$filter",
      [fromAnyOf(senders), receivedBetween(since, until)]
        .filter(Boolean)
        .join(" and ")
    )
    first.searchParams.set("$select", accepts ? METADATA_SELECT : MESSAGE_SELECT)
    first.searchParams.set("$top", String(PAGE_SIZE))
    const messages: BankEmailMessage[] = []
    let url: string | undefined = first.toString()
    for (let page = 0; url && page < MAX_PAGES; page++) {
      await guard?.()
      const data: GraphPage = await graphJson<GraphPage>(mailboxId, url)
      if (!accepts) messages.push(...data.value.map(toBankEmailMessage))
      else {
        const allowed = senders && new Set(senders.map((sender) => sender.trim().toLowerCase()))
        const filter: MailFilter = (metadata) =>
          (!allowed || allowed.has(metadata.from.trim().toLowerCase())) && metadata.receivedAt >= since &&
          (!until || metadata.receivedAt <= until) && accepts(metadata)
        for (let i = 0; i < data.value.length; i += PARALLEL_READS) {
          await guard?.()
          const batch = await Promise.all(data.value.slice(i, i + PARALLEL_READS).map((metadata) =>
            readAcceptedMessage(mailboxId, metadata, filter)
          ))
          for (const message of batch) if (message) messages.push(message)
        }
      }
      url = data["@odata.nextLink"]
    }
    if (url) throw new Error("La lectura de correo excedió el límite de páginas; no se avanzó el cursor.")
    return messages
  },

  async lastMessageDate(mailboxId, senders, since, until) {
    const dates = await Promise.all(
      senders.map((sender) => latestFromSender(mailboxId, sender, since, until))
    )
    const times = dates.filter((d) => d !== null).map((d) => d.getTime())
    return times.length ? new Date(Math.max(...times)) : null
  },

  async startDelta(mailboxId, since) {
    const first = new URL(`${GRAPH}/me/mailFolders/inbox/messages/delta`)
    first.searchParams.set(
      "$filter",
      `receivedDateTime ge ${since.toISOString()}`
    )
    first.searchParams.set("$select", "id")
    let url: string | undefined = first.toString()
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const data: GraphPage = await graphJson<GraphPage>(mailboxId, url)
      if (data["@odata.deltaLink"]) return data["@odata.deltaLink"]
      url = data["@odata.nextLink"]
    }
    throw new Error("Graph no entregó deltaLink para el Inbox")
  },

  async runDelta(mailboxId, deltaLink, senders, accepts) {
    const ids = new Set<string>()
    const allowed = senders && new Set(senders.map((sender) => sender.trim().toLowerCase()))
    let url: string | undefined = deltaLink
    let nextDelta = deltaLink
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const response = await graphFetch(mailboxId, url)
      if (response.status === 410) throw new EmailDeltaExpiredError()
      if (!response.ok) throw new Error(`Microsoft Graph respondió ${response.status}`)
      const data = (await response.json()) as GraphPage
      for (const item of data.value)
        if (!item["@removed"] && item.id) ids.add(item.id)
      if (data["@odata.deltaLink"]) {
        nextDelta = data["@odata.deltaLink"]
        url = undefined
      } else {
        url = data["@odata.nextLink"]
      }
    }
    if (url) throw new Error("La lectura de correo excedió el límite de páginas; no se avanzó el cursor.")
    const messages: BankEmailMessage[] = []
    for (const id of ids) {
      if (accepts) {
        if (allowed && !allowed.size) continue
        const filter: MailFilter = (metadata) =>
          (!allowed || allowed.has(metadata.from.trim().toLowerCase())) && accepts(metadata)
        const message = await this.fetchMessage(mailboxId, id, filter)
        if (message) messages.push(message)
        continue
      }
      if (allowed) {
        if (!allowed.size) continue
        const metadata = await readMessage(mailboxId, id, "id,from")
        if (!metadata || !allowed.has((metadata.from?.emailAddress?.address ?? "").trim().toLowerCase())) continue
      }
      const msg = await this.fetchMessage(mailboxId, id)
      if (msg && (!allowed || allowed.has(msg.from.trim().toLowerCase()))) messages.push(msg)
    }
    return { messages, deltaLink: nextDelta }
  },

  async fetchMessage(mailboxId, messageId, accepts) {
    if (accepts) {
      const metadata = await readMessage(mailboxId, messageId, METADATA_SELECT, "inbox")
      return metadata ? readAcceptedMessage(mailboxId, metadata, accepts) : null
    }
    const message = await readMessage(mailboxId, messageId, MESSAGE_SELECT)
    return message ? toBankEmailMessage(message) : null
  },

  async ensureSubscription(mailboxId) {
    const cfg = await outlookConfig()
    if (!cfg.webhookUrl) return null
    const expiresAt = new Date(Date.now() + SUBSCRIPTION_LIFETIME_MS)
    const row = await prisma.emailMailbox.findUnique({
      where: { id: mailboxId },
    })
    if (!row) throw new EmailConnectionNotFoundError()

    if (row.subscriptionId) {
      const res = await graphFetch(
        mailboxId,
        `${GRAPH}/subscriptions/${encodeURIComponent(row.subscriptionId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ expirationDateTime: expiresAt.toISOString() }),
        }
      )
      if (res.ok) return { subscriptionId: row.subscriptionId, expiresAt }
      if (res.status !== 404) {
        throw new Error(`No se pudo renovar la suscripción (${res.status})`)
      }
    }

    const created = await graphJson<{ id: string; expirationDateTime: string }>(
      mailboxId,
      `${GRAPH}/subscriptions`,
      {
        method: "POST",
        body: JSON.stringify({
          changeType: "created",
          notificationUrl: cfg.webhookUrl,
          resource: "me/mailFolders('inbox')/messages",
          expirationDateTime: expiresAt.toISOString(),
          clientState: graphClientState(mailboxId),
        }),
      }
    )
    return {
      subscriptionId: created.id,
      expiresAt: new Date(created.expirationDateTime),
    }
  },

  async deleteSubscription(mailboxId) {
    const row = await prisma.emailMailbox.findUnique({
      where: { id: mailboxId },
    })
    if (!row?.subscriptionId) return
    await graphFetch(
      mailboxId,
      `${GRAPH}/subscriptions/${encodeURIComponent(row.subscriptionId)}`,
      {
        method: "DELETE",
      }
    ).catch(() => {})
  },
}
