import {
  type BankMailProvider,
  EmailConnectionNotFoundError,
  EmailReauthRequiredError,
} from "../../../domain/finance/email-connection.domain.ts"
import { decryptSecret, EMAIL_PURPOSE, encryptSecret } from "../../crypto/secret-crypto.ts"
import { prisma } from "../../database/prisma/client.ts"
import { createGmailApi } from "./gmail-api.ts"
import { gmailFetch, refreshTokens } from "./gmail-oauth.ts"

type Access = {
  token: string
  expiresAt: number
  credential: { refreshTokenEnc: string; refreshTokenIv: string }
}

async function authorize(mailboxId: string, cached?: Access, rejected?: Access): Promise<Access> {
  const row = await prisma.emailMailbox.findUnique({
    where: { id: mailboxId, emailProvider: "gmail", ...cached?.credential },
    select: { refreshTokenEnc: true, refreshTokenIv: true },
  })
  if (!row) throw new EmailConnectionNotFoundError()
  if (cached && cached !== rejected && cached.expiresAt > Date.now() + 60_000) return cached

  const refreshToken = decryptSecret(row.refreshTokenEnc, row.refreshTokenIv, EMAIL_PURPOSE)
  const tokens = await refreshTokens(refreshToken)
  // La baja o reconexión también puede ocurrir durante el canje con Google.
  const where = { id: mailboxId, emailProvider: "gmail", ...row }
  let credential = row
  if (tokens.refreshToken && tokens.refreshToken !== refreshToken) {
    const { enc, iv } = encryptSecret(tokens.refreshToken, EMAIL_PURPOSE)
    credential = { refreshTokenEnc: enc, refreshTokenIv: iv }
    const updated = await prisma.emailMailbox.updateMany({ where, data: credential })
    if (!updated.count) throw new EmailConnectionNotFoundError()
  } else if (!(await prisma.emailMailbox.findUnique({ where, select: { id: true } }))) {
    throw new EmailConnectionNotFoundError()
  }
  return { token: tokens.accessToken, expiresAt: tokens.expiresAt, credential }
}

function authenticatedRequest(mailboxId: string) {
  let cached: Access | undefined
  let pending: Promise<Access> | undefined

  // Las lecturas paralelas comparten la consulta en curso. La siguiente
  // página o lote vuelve a comprobar la credencial aunque el token siga vigente.
  function access(rejected?: Access) {
    pending ??= authorize(mailboxId, cached, rejected)
      .then((current) => {
        cached = current
        return current
      })
      .finally(() => { pending = undefined })
    return pending
  }

  return async (path: string, init?: RequestInit) => {
    const current = await access()
    const res = await gmailFetch(current.token, path, init)
    if (res.status !== 401) return res
    const retry = await gmailFetch((await access(current)).token, path, init)
    if (retry.status === 401) throw new EmailReauthRequiredError()
    return retry
  }
}

function api(mailboxId: string) {
  return createGmailApi(authenticatedRequest(mailboxId))
}

export function gmailPushConfigured() {
  return Boolean(
    process.env.GMAIL_PUBSUB_TOPIC?.trim() &&
    process.env.GMAIL_PUBSUB_SUBSCRIPTION?.trim() &&
    process.env.GMAIL_PUSH_SERVICE_ACCOUNT?.trim() &&
    process.env.GMAIL_WEBHOOK_URL?.trim()
  )
}

export const gmailMailProvider: BankMailProvider = {
  listMessagesSince(mailboxId, since, until, senders, onProgress) {
    return api(mailboxId).listMessagesSince(since, until, senders, onProgress)
  },
  lastMessageDate(mailboxId, senders, since, until) {
    return api(mailboxId).lastMessageDate(senders, since, until)
  },
  startDelta(mailboxId) {
    return api(mailboxId).startDelta()
  },
  runDelta(mailboxId, deltaLink, senders) {
    return api(mailboxId).runDelta(deltaLink, senders)
  },
  async fetchMessage() {
    // Gmail notifica cambios de historial, nunca ids individuales.
    return null
  },
  async ensureSubscription(mailboxId) {
    const topic = process.env.GMAIL_PUBSUB_TOPIC?.trim()
    if (!topic) return null
    if (!gmailPushConfigured())
      throw new Error("La configuración de avisos de Gmail está incompleta")
    const expiresAt = await api(mailboxId).watch(topic)
    return { subscriptionId: `gmail:${mailboxId}`, expiresAt }
  },
  async deleteSubscription(mailboxId) {
    const mailbox = await prisma.emailMailbox.findUnique({
      where: { id: mailboxId, emailProvider: "gmail" },
      select: { emailAddress: true, subscriptionId: true },
    })
    if (!mailbox?.subscriptionId) return
    // users.stop suspende las notificaciones de la dirección para todo el proyecto.
    const shared = await prisma.emailMailbox.findFirst({
      where: {
        id: { not: mailboxId },
        emailProvider: "gmail",
        emailAddress: { equals: mailbox.emailAddress, mode: "insensitive" },
        status: { in: ["active", "error"] },
      },
      select: { id: true },
    })
    if (shared) return
    const response = await authenticatedRequest(mailboxId)("stop", { method: "POST" })
    if (!response.ok) throw new Error(`Gmail respondió ${response.status}`)
  },
}
