import { EmailDeltaExpiredError, type BankEmailMessage, type MailFilter, type MailReadGuard, type ReadProgress, type NoticeCandidate } from "../../../domain/finance/email-connection.domain.ts"
import { gmailBodyParts, gmailMessage, gmailMetadata, type GmailMessage, type GmailMetadata } from "./gmail-message.ts"

type RequestGmail = (path: string, init?: RequestInit) => Promise<Response>
type Ref = { id: string }
type Page = {
  messages?: Ref[]
  history?: {
    messagesAdded?: { message: Ref }[]
    labelsAdded?: { message: Ref; labelIds?: string[] }[]
    labelsRemoved?: { message: Ref; labelIds?: string[] }[]
  }[]
  historyId?: string
  nextPageToken?: string
}

const MAX_PAGES = 40
const MAX_MESSAGES = 2000
const PARALLEL_READS = 5
const EXCLUDED_LABELS = ["TRASH", "SPAM", "DRAFT", "SENT", "CHAT"]
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000]
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

class GmailListLimitError extends Error {}

async function inBatches<T, U>(items: T[], read: (item: T) => Promise<U | null>, guard?: MailReadGuard) {
  const result: U[] = []
  for (let i = 0; i < items.length; i += PARALLEL_READS) {
    await guard?.()
    const batch = await Promise.all(items.slice(i, i + PARALLEL_READS).map(read))
    for (const item of batch) if (item !== null) result.push(item)
  }
  return result
}

function allowedSenders(senders: string[]) {
  return new Set(senders.map((s) => s.trim().toLowerCase()).filter(Boolean))
}

function newest(matches: GmailMetadata[]) {
  return matches.length ? new Date(Math.max(...matches.map((m) => +m.receivedAt))) : null
}

async function errorReasons(response: Response) {
  const body = await response.clone().json().catch(() => null)
  const error = body?.error
  const found = [error?.status, ...[...(error?.errors ?? []), ...(error?.details ?? [])].map((e) => e?.reason)]
  return found.filter((r): r is string => typeof r === "string" && /^[A-Za-z_]{1,60}$/.test(r))
}

async function rateLimited(response: Response) {
  if (response.status === 429) return true
  if (response.status !== 403) return false
  return (await errorReasons(response)).some((r) => /rate_?limit|RESOURCE_EXHAUSTED/i.test(r))
}

export async function gmailJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const reason = (await errorReasons(response)).at(-1)
    throw new Error(`Gmail respondió ${response.status}${reason ? ` (${reason})` : ""}`)
  }
  try {
    return await response.json()
  } catch {
    throw new Error("Respuesta de Gmail inválida")
  }
}

function cursor(historyId?: string) {
  if (typeof historyId !== "string" || !/^\d+$/.test(historyId))
    throw new Error("Gmail no entregó un identificador de historial válido")
  return historyId
}

function search(senders: Set<string>, since: Date, until?: Date) {
  const terms = [
    `{${Array.from(senders, (s) => `from:${s}`).join(" ")}}`,
    `after:${Math.floor(since.getTime() / 1000) - 1}`,
    "-in:trash -in:spam -in:drafts -in:sent -in:chats",
  ]
  if (until) terms.push(`before:${Math.floor(until.getTime() / 1000) + 1}`)
  return new URLSearchParams({ q: terms.join(" ") })
}

export function createGmailApi(send: RequestGmail, wait = sleep) {
  async function request(path: string, init?: RequestInit, guard?: MailReadGuard) {
    for (const delay of RETRY_DELAYS_MS) {
      const res = await send(path, init)
      if (!(await rateLimited(res))) return res
      await wait(delay + Math.random() * delay)
      await guard?.()
    }
    return send(path, init)
  }

  async function list(resource: "messages" | "history", params: URLSearchParams, guard?: MailReadGuard) {
    const ids = new Set<string>()
    params.set("maxResults", "100")
    for (let page = 0; page < MAX_PAGES; page++) {
      await guard?.()
      const res = await request(`${resource}?${params}`, undefined, guard)
      if (resource === "history" && res.status === 404) throw new EmailDeltaExpiredError()
      const data = await gmailJson<Page>(res)
      const refs = resource === "messages"
        ? data.messages ?? []
        : (data.history ?? []).flatMap((h) => [
          ...(h.messagesAdded ?? []).map((m) => m.message),
          ...(h.labelsAdded ?? [])
            .filter((change) => change.labelIds?.includes("INBOX"))
            .map((change) => change.message),
          ...(h.labelsRemoved ?? [])
            .filter((change) => change.labelIds?.some((label) => label === "SPAM" || label === "TRASH"))
            .map((change) => change.message),
        ])
      for (const ref of refs) {
        if (!ref.id) throw new Error("Gmail no entregó el identificador del mensaje")
        ids.add(ref.id)
        if (ids.size > MAX_MESSAGES) {
          if (resource === "history") throw new EmailDeltaExpiredError()
          throw new GmailListLimitError("Se excedió el límite de mensajes de Gmail")
        }
      }
      if (!data.nextPageToken) return { ids: [...ids], historyId: data.historyId }
      params.set("pageToken", data.nextPageToken)
    }
    if (resource === "history") throw new EmailDeltaExpiredError()
    throw new GmailListLimitError("Se excedió el límite de páginas de Gmail")
  }

  async function messageIds(senders: Set<string>, since: Date, until?: Date, guard?: MailReadGuard): Promise<string[]> {
    try {
      return (await list("messages", search(senders, since, until), guard)).ids
    } catch (error) {
      if (!(error instanceof GmailListLimitError)) throw error
      const end = until ?? new Date()
      if (+end <= +since) throw error
      const middle = Math.floor((+since + +end) / 2)
      const first = await messageIds(senders, since, new Date(middle), guard)
      const last = await messageIds(senders, new Date(middle + 1), end, guard)
      return [...new Set([...first, ...last])]
    }
  }

  async function get(id: string, format: "metadata" | "full", guard?: MailReadGuard) {
    const params = new URLSearchParams({ format })
    if (format === "metadata") {
      params.append("metadataHeaders", "From")
      params.append("metadataHeaders", "Subject")
      params.append("metadataHeaders", "Message-ID")
      params.set("fields", "id,labelIds,internalDate,payload/headers")
    }
    const res = await request(`messages/${encodeURIComponent(id)}?${params}`, undefined, guard)
    if (res.status === 404) return null
    const raw = await gmailJson<GmailMessage>(res)
    if (raw.id !== id) return null
    return !(raw.labelIds ?? []).some((label) => EXCLUDED_LABELS.includes(label)) ? raw : null
  }

  async function messageWithBody(raw: GmailMessage, guard?: MailReadGuard) {
    if (!raw.payload || !raw.id) return null
    const separateBodies = gmailBodyParts(raw.payload).filter((part) => part.body?.attachmentId && !part.body.data)
    for (const part of separateBodies) {
      const attachmentId = part.body?.attachmentId
      if (!attachmentId) continue
      await guard?.()
      const res = await request(`messages/${encodeURIComponent(raw.id)}/attachments/${encodeURIComponent(attachmentId)}`, undefined, guard)
      if (res.status === 404) continue
      const body = await gmailJson<{ data?: string }>(res)
      if (typeof body.data !== "string") throw new Error("Gmail no entregó el cuerpo del mensaje")
      part.body = { data: body.data }
    }
    const message = gmailMessage(raw)
    if (!message && separateBodies.length) throw new Error("Gmail no entregó el cuerpo del mensaje")
    return message
  }

  async function metadata(ids: string[], senders: Set<string>, since?: Date, until?: Date, accepts?: MailFilter, guard?: MailReadGuard) {
    if (!senders.size) return []
    return inBatches(ids, async (id) => {
      const raw = await get(id, "metadata", guard)
      const meta = raw && gmailMetadata(raw)
      if (!meta || !senders.has(meta.from) || (accepts && !accepts(meta))) return null
      if (since && meta.receivedAt < since) return null
      if (until && meta.receivedAt > until) return null
      return meta
    }, guard)
  }

  function messagesFor(matches: GmailMetadata[], onProgress?: (progress: ReadProgress) => void, accepts?: MailFilter, guard?: MailReadGuard) {
    let read = 0
    onProgress?.({ read, total: matches.length })
    return inBatches(matches, async (meta) => {
      const full = await get(meta.id, "full", guard)
      onProgress?.({ read: ++read, total: matches.length })
      const current = full && gmailMetadata(full)
      if (!full || !current || current.from !== meta.from || +current.receivedAt !== +meta.receivedAt || current.subject !== meta.subject || (accepts && !accepts(current)))
        return null
      return messageWithBody(full, guard)
    }, guard)
  }

  function noticeFilter(senders: string[], since: Date, until: Date, accepts: MailFilter) {
    const allowed = allowedSenders(senders)
    return (meta: GmailMetadata) =>
      allowed.has(meta.from) && Number.isFinite(+meta.receivedAt) &&
      meta.receivedAt >= since && meta.receivedAt < until && accepts(meta)
  }

  function sameNotice(meta: GmailMetadata, current: GmailMetadata) {
    return current.id === meta.id && current.internetMessageId === meta.internetMessageId &&
      current.from === meta.from && +current.receivedAt === +meta.receivedAt && current.subject === meta.subject
  }

  async function readNotice(meta: GmailMetadata, matches: (meta: GmailMetadata) => boolean, guard?: MailReadGuard) {
    const raw = await get(meta.id, "full", guard)
    const current = raw && gmailMetadata(raw)
    if (!raw || !current || !sameNotice(meta, current) || !matches(current)) return null
    const message = await messageWithBody(raw, guard)
    return message && matches(message) ? message : null
  }

  async function* noticePages(since: Date, until: Date, senders: string[], matches: (meta: GmailMetadata) => boolean, guard?: MailReadGuard) {
    const allowed = allowedSenders(senders)
    if (!allowed.size) return
    const params = search(allowed, since, until)
    params.set("maxResults", "100")
    const seen = new Set<string>()
    const pages = new Set<string>()
    for (;;) {
      await guard?.()
      const data = await gmailJson<Page>(await request(`messages?${params}`, undefined, guard))
      const ids: string[] = []
      for (const ref of data.messages ?? []) {
        if (!ref.id) throw new Error("Gmail no entregó el identificador del mensaje")
        if (!seen.has(ref.id)) ids.push(ref.id)
        seen.add(ref.id)
      }
      yield await inBatches(ids, async id => {
        const raw = await get(id, "metadata", guard)
        const meta = raw && gmailMetadata(raw)
        return meta && matches(meta) ? meta : null
      }, guard)
      if (!data.nextPageToken) return
      if (pages.has(data.nextPageToken)) throw new Error("Gmail repitió una página de mensajes")
      pages.add(data.nextPageToken)
      params.set("pageToken", data.nextPageToken)
    }
  }

  return {
    async listNoticeCandidates(since: Date, until: Date, senders: string[], accepts: MailFilter, guard?: MailReadGuard) {
      const matches = noticeFilter(senders, since, until, accepts)
      const candidates: NoticeCandidate[] = []
      const slots = Array.from({ length: PARALLEL_READS }, () => Promise.resolve())
      let nextSlot = 0
      for await (const page of noticePages(since, until, senders, matches, guard)) {
        for (const meta of page) candidates.push({
          header: { ...meta, receivedAt: new Date(+meta.receivedAt) },
          read() {
            const slot = nextSlot++ % PARALLEL_READS
            const reading = slots[slot].then(async () => {
              await guard?.()
              const raw = await get(meta.id, "metadata", guard)
              const current = raw && gmailMetadata(raw)
              if (!current || !sameNotice(meta, current) || !matches(current)) return null
              await guard?.()
              const message = await readNotice(meta, matches, guard)
              await guard?.()
              return message
            })
            slots[slot] = reading.then(() => {}, () => {})
            return reading
          },
        })
      }
      return candidates
    },

    async listTransferMessages(since: Date, until: Date, senders: string[], accepts: MailFilter, guard?: MailReadGuard) {
      const matches = noticeFilter(senders, since, until, accepts)
      const messages: BankEmailMessage[] = []
      for await (const candidates of noticePages(since, until, senders, matches, guard))
        messages.push(...await inBatches(candidates, meta => readNotice(meta, matches, guard), guard))
      return messages
    },

    async listMessagesSince(
      since: Date,
      until?: Date,
      senders: string[] = [],
      onProgress?: (progress: ReadProgress) => void,
      accepts?: MailFilter,
      guard?: MailReadGuard
    ) {
      const allowed = allowedSenders(senders)
      if (!allowed.size) return []
      const ids = await messageIds(allowed, since, until, guard)
      return messagesFor(await metadata(ids, allowed, since, until, accepts, guard), onProgress, accepts, guard)
    },

    async lastMessageDate(senders: string[], since: Date, until: Date) {
      const allowed = allowedSenders(senders)
      if (!allowed.size) return null
      const params = search(allowed, since, until)
      params.set("maxResults", String(PARALLEL_READS))
      const first = await gmailJson<Page>(await request(`messages?${params}`))
      const seen = new Set(first.messages?.map((m) => m.id))
      const best = newest(await metadata([...seen], allowed, since, until))
      if (!first.nextPageToken || (best && +best === +until)) return best

      const from = best ? new Date(+best + 1) : since
      const query = search(allowed, from, until)
      if (!best) query.set("pageToken", first.nextPageToken)
      const { ids } = await list("messages", query)
      const remaining = ids.filter((id) => !seen.has(id))
      return newest(await metadata(remaining, allowed, from, until)) ?? best
    },

    async startDelta() {
      const profile = await gmailJson<{ historyId?: string }>(await request("profile"))
      return cursor(profile.historyId)
    },

    async runDelta(deltaLink: string, senders: string[] = [], accepts?: MailFilter) {
      const params = new URLSearchParams({ startHistoryId: deltaLink })
      for (const type of ["messageAdded", "labelAdded", "labelRemoved"]) params.append("historyTypes", type)
      const { ids, historyId } = await list("history", params)
      const next = cursor(historyId)
      const messages = await messagesFor(await metadata(ids, allowedSenders(senders), undefined, undefined, accepts), undefined, accepts)
      return { messages, deltaLink: next }
    },

    async fetchMessage(id: string, accepts: MailFilter) {
      const raw = await get(id, "metadata")
      const meta = raw && gmailMetadata(raw)
      if (!meta || !accepts(meta)) return null
      return (await messagesFor([meta], undefined, accepts))[0] ?? null
    },

    async watch(topic: string) {
      const res = await request("watch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ topicName: topic, labelIds: EXCLUDED_LABELS.filter((label) => label !== "CHAT"), labelFilterBehavior: "exclude" }),
      })
      const { expiration } = await gmailJson<{ expiration: string }>(res)
      const expiresAt = new Date(Number(expiration))
      if (!expiration || !Number.isFinite(expiresAt.getTime()))
        throw new Error("Gmail no entregó el vencimiento de la suscripción")
      return expiresAt
    },
  }
}
