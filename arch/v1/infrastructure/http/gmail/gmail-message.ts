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

export type GmailMetadata = Pick<BankEmailMessage, "id" | "from" | "receivedAt">

function header(part: Part, name: string): string | null {
  const values = part.headers?.filter((h) => h.name.toLowerCase() === name)
  return values?.length === 1 ? values[0].value.trim() || null : null
}

// Aceptamos una dirección sola o con nombre visible. Un nombre entre comillas
// puede contener otra dirección: solo cuenta la que está entre < y >.
export function gmailMetadata(raw: GmailMessage): GmailMetadata | null {
  if (!raw.id || !raw.payload || !raw.internalDate || !/^\d+$/.test(raw.internalDate))
    return null
  const receivedAt = new Date(Number(raw.internalDate))
  const value = header(raw.payload, "from")
  if (!value || !Number.isFinite(receivedAt.getTime())) return null
  const named = /^(?:"(?:[^"\\\r\n]|\\.)*"\s*|[^"<>@,;:\r\n]*)<([^<>]+)>$/.exec(value)
  const from = (named?.[1] ?? value).trim().toLowerCase()
  if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(from)) return null
  return { id: raw.id, from, receivedAt }
}

// Gmail entrega el cuerpo ya convertido a UTF-8 pero conserva el charset original del encabezado
// (MACH declara iso-8859-1). El declarado solo sirve si los bytes no son UTF-8 válido.
function decode(bytes: Buffer, charset?: string) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder(charset).decode(bytes)
  }
}

// Recorre solo contenedores multipart. Un message/rfc822 puede incluir un
// mensaje entero con su propio HTML, que no pertenece al aviso original.
function bodyText(part: Part): { text: string; html: boolean } | null {
  if (
    part.filename || part.body?.attachmentId ||
    part.headers?.some((h) =>
      h.name.toLowerCase() === "content-disposition" && /^\s*attachment\b/i.test(h.value)
    )
  ) return null

  const type = part.mimeType?.toLowerCase()
  if (type?.startsWith("multipart/")) {
    let plain = null
    for (const child of part.parts ?? []) {
      const body = bodyText(child)
      if (body?.html) return body
      plain ??= body
    }
    return plain
  }

  if (type !== "text/html" && type !== "text/plain") return null
  const data = part.body?.data
  if (!data || !/^[\w-]+={0,2}$/.test(data)) return null
  const charset = header(part, "content-type")?.match(/charset\s*=\s*["']?([^"';\s]+)/i)?.[1]
  try {
    const text = decode(Buffer.from(data, "base64url"), charset)
    return text.trim() ? { text, html: type === "text/html" } : null
  } catch {
    return null // codificación desconocida
  }
}

export function gmailMessage(raw: GmailMessage): BankEmailMessage | null {
  const metadata = gmailMetadata(raw)
  if (!metadata || !raw.payload) return null
  const body = bodyText(raw.payload)
  if (!body) return null
  return {
    ...metadata,
    internetMessageId: header(raw.payload, "message-id"),
    subject: header(raw.payload, "subject") ?? "",
    htmlBody: body.text,
  }
}
