import type { BankEmailMessage } from "../../../domain/finance/email-connection.domain.ts"

type Part = {
  headers?: { name: string; value: string }[]
  mimeType?: string
  filename?: string
  body?: { data?: string; attachmentId?: string }
  parts?: Part[]
}

export type GmailMessage = {
  id?: string
  internalDate?: string
  labelIds?: string[]
  payload?: Part
  snippet?: string
}

export type GmailMetadata = Pick<BankEmailMessage, "id" | "internetMessageId" | "from" | "subject" | "receivedAt">

function header(part: Part, name: string): string | null {
  const values = part.headers?.filter((h) => h.name.toLowerCase() === name)
  return values?.length === 1 ? values[0].value.trim() || null : null
}

export function gmailMetadata(raw: GmailMessage): GmailMetadata | null {
  if (!raw.id || !raw.payload || !raw.internalDate || !/^\d+$/.test(raw.internalDate))
    return null
  const receivedAt = new Date(Number(raw.internalDate))
  const value = header(raw.payload, "from")
  if (!value || !Number.isFinite(receivedAt.getTime())) return null
  const named = /^(?:"(?:[^"\\\r\n]|\\.)*"\s*|[^"<>@,;:\r\n]*)<([^<>]+)>$/.exec(value)
  const from = (named?.[1] ?? value).trim().toLowerCase()
  if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(from)) return null
  return { id: raw.id, internetMessageId: header(raw.payload, "message-id"), from, subject: header(raw.payload, "subject") ?? "", receivedAt }
}

function decode(bytes: Buffer, charset?: string) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder(charset).decode(bytes)
  }
}

export function gmailBodyParts(part: Part): Part[] {
  if (
    part.filename ||
    part.headers?.some((h) =>
      h.name.toLowerCase() === "content-disposition" && /^\s*attachment\b/i.test(h.value)
    )
  ) return []
  const type = part.mimeType?.toLowerCase()
  if (type?.startsWith("multipart/")) return (part.parts ?? []).flatMap(gmailBodyParts)
  return type === "text/html" || type === "text/plain" ? [part] : []
}

function bodyText(part: Part): { text: string; html: boolean } | null {
  let plain = null
  for (const leaf of gmailBodyParts(part)) {
    const data = leaf.body?.data
    if (!data || !/^[\w-]+={0,2}$/.test(data)) continue
    const charset = header(leaf, "content-type")?.match(/charset\s*=\s*["']?([^"';\s]+)/i)?.[1]
    try {
      const text = decode(Buffer.from(data, "base64url"), charset)
      if (!text.trim()) continue
      if (leaf.mimeType?.toLowerCase() === "text/html") return { text, html: true }
      plain ??= { text, html: false }
    } catch {
      continue
    }
  }
  return plain
}

export function gmailMessage(raw: GmailMessage): BankEmailMessage | null {
  const metadata = gmailMetadata(raw)
  if (!metadata || !raw.payload) return null
  const body = bodyText(raw.payload)
  if (!body) return null
  return {
    ...metadata,
    subject: header(raw.payload, "subject") ?? "",
    htmlBody: body.text,
  }
}
