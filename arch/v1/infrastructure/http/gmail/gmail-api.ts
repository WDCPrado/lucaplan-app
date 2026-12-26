import { EmailDeltaExpiredError, type ReadProgress } from "../../../domain/finance/email-connection.domain.ts"
import { gmailMessage, gmailMetadata, type GmailMessage, type GmailMetadata } from "./gmail-message.ts"

type RequestGmail = (path: string, init?: RequestInit) => Promise<Response>
type Ref = { id: string }
type Page = {
  messages?: Ref[]
  history?: { messagesAdded?: { message: Ref }[] }[]
  historyId?: string
  nextPageToken?: string
}

const MAX_PAGES = 40
const MAX_MESSAGES = 2000
const PARALLEL_READS = 5
// Gmail da 6.000 unidades por usuario y por minuto: remitente (20) + cuerpo (60) son unos 75 avisos.
// El escaneo inicial puede pasarse, así que las esperas suman más de un minuto (63 s como mínimo).
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000]
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function inBatches<T, U>(items: T[], read: (item: T) => Promise<U | null>) {
  const result: U[] = []
  for (let i = 0; i < items.length; i += PARALLEL_READS) {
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

// Solo el código del motivo (p. ej. userRateLimitExceeded): el mensaje puede traer datos del buzón.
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

// Un error de JSON puede contener texto de la respuesta. Nunca propagarlo al log.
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
  // La búsqueda tiene resolución de segundos. Ampliamos los bordes y
  // verificamos la ventana inclusiva en milisegundos con internalDate.
  const terms = [
    `{${Array.from(senders, (s) => `from:${s}`).join(" ")}}`,
    `after:${Math.floor(since.getTime() / 1000) - 1}`,
  ]
  if (until) terms.push(`before:${Math.floor(until.getTime() / 1000) + 1}`)
  return new URLSearchParams({ labelIds: "INBOX", q: terms.join(" ") })
}

export function createGmailApi(send: RequestGmail, wait = sleep) {
  async function request(path: string, init?: RequestInit) {
    for (const delay of RETRY_DELAYS_MS) {
      const res = await send(path, init)
      if (!(await rateLimited(res))) return res
      await wait(delay + Math.random() * delay) // azar amplio: las lecturas paralelas no vuelven juntas
    }
    return send(path, init)
  }

  // Reunir los ids primero. Un tope, página fallida o cursor ausente
  // invalida la lectura entera y permite reintentar desde el cursor anterior.
  async function list(resource: "messages" | "history", params: URLSearchParams) {
    const ids = new Set<string>()
    params.set("maxResults", "100")
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await request(`${resource}?${params}`)
      if (resource === "history" && res.status === 404) throw new EmailDeltaExpiredError()
      const data = await gmailJson<Page>(res)
      const refs = resource === "messages"
        ? data.messages ?? []
        : (data.history ?? []).flatMap((h) => (h.messagesAdded ?? []).map((m) => m.message))
      for (const ref of refs) {
        if (!ref.id) throw new Error("Gmail no entregó el identificador del mensaje")
        ids.add(ref.id)
        if (ids.size > MAX_MESSAGES) {
          // Un historial demasiado grande se recupera con la búsqueda por remitentes.
          if (resource === "history") throw new EmailDeltaExpiredError()
          throw new Error("Se excedió el límite de mensajes de Gmail")
        }
      }
      if (!data.nextPageToken) return { ids: [...ids], historyId: data.historyId }
      params.set("pageToken", data.nextPageToken)
    }
    if (resource === "history") throw new EmailDeltaExpiredError()
    throw new Error("Se excedió el límite de páginas de Gmail")
  }

  async function get(id: string, format: "metadata" | "full") {
    const params = new URLSearchParams({ format })
    if (format === "metadata") {
      params.set("metadataHeaders", "From")
      params.set("fields", "id,labelIds,internalDate,payload/headers")
    }
    const res = await request(`messages/${encodeURIComponent(id)}?${params}`)
    if (res.status === 404) return null // borrado después del listado
    const raw = await gmailJson<GmailMessage>(res)
    return raw.id === id && raw.labelIds?.includes("INBOX") ? raw : null
  }

  async function metadata(ids: string[], senders: Set<string>, since?: Date, until?: Date) {
    if (!senders.size) return []
    return inBatches(ids, async (id) => {
      const raw = await get(id, "metadata")
      const meta = raw && gmailMetadata(raw)
      if (!meta || !senders.has(meta.from)) return null
      if (since && meta.receivedAt < since) return null
      if (until && meta.receivedAt > until) return null
      return meta
    })
  }

  function messagesFor(matches: GmailMetadata[], onProgress?: (progress: ReadProgress) => void) {
    let read = 0
    onProgress?.({ read, total: matches.length })
    return inBatches(matches, async (meta) => {
      const full = await get(meta.id, "full")
      onProgress?.({ read: ++read, total: matches.length })
      const message = full && gmailMessage(full)
      if (!message || message.from !== meta.from || +message.receivedAt !== +meta.receivedAt)
        return null
      return message
    })
  }

  return {
    async listMessagesSince(
      since: Date,
      until?: Date,
      senders: string[] = [],
      onProgress?: (progress: ReadProgress) => void
    ) {
      const allowed = allowedSenders(senders)
      if (!allowed.size) return []
      const { ids } = await list("messages", search(allowed, since, until))
      return messagesFor(await metadata(ids, allowed, since, until), onProgress)
    },

    async lastMessageDate(senders: string[], since: Date, until: Date) {
      const allowed = allowedSenders(senders)
      if (!allowed.size) return null
      // El listado no garantiza el orden. Una muestra da un piso comprobado
      // para buscar solo los avisos que podrían ser más recientes.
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

    async runDelta(deltaLink: string, senders: string[] = []) {
      const { ids, historyId } = await list("history", new URLSearchParams({
        startHistoryId: deltaLink,
        historyTypes: "messageAdded",
        labelId: "INBOX",
      }))
      const next = cursor(historyId)
      const messages = await messagesFor(await metadata(ids, allowedSenders(senders)))
      return { messages, deltaLink: next }
    },

    async watch(topic: string) {
      const res = await request("watch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ topicName: topic, labelIds: ["INBOX"], labelFilterBehavior: "include" }),
      })
      // El historyId de watch puede estar por delante de cambios sin leer.
      const { expiration } = await gmailJson<{ expiration: string }>(res)
      const expiresAt = new Date(Number(expiration))
      if (!expiration || !Number.isFinite(expiresAt.getTime()))
        throw new Error("Gmail no entregó el vencimiento de la suscripción")
      return expiresAt
    },
  }
}
