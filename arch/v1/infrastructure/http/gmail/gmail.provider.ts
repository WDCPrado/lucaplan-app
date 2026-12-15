import {
  type BankMailProvider,
  EmailConnectionNotFoundError,
  EmailReauthRequiredError,
} from "../../../domain/finance/email-connection.domain.ts"
import { decryptSecret, EMAIL_PURPOSE, encryptSecret } from "../../crypto/secret-crypto.ts"
import { prisma } from "../../database/prisma/client.ts"
import { createGmailApi } from "./gmail-api.ts"
import { gmailFetch, refreshTokens } from "./gmail-oauth.ts"

async function renew(mailboxId: string) {
  const row = await prisma.emailMailbox.findUnique({
    where: { id: mailboxId, emailProvider: "gmail" },
    select: { refreshTokenEnc: true, refreshTokenIv: true },
  })
  if (!row) throw new EmailConnectionNotFoundError()
  const refreshToken = decryptSecret(row.refreshTokenEnc, row.refreshTokenIv, EMAIL_PURPOSE)
  const tokens = await refreshTokens(refreshToken)
  if (tokens.refreshToken && tokens.refreshToken !== refreshToken) {
    const { enc, iv } = encryptSecret(tokens.refreshToken, EMAIL_PURPOSE)
    // Una reconexión concurrente ya tiene credenciales nuevas.
    await prisma.emailMailbox.update({
      where: { id: mailboxId, emailProvider: "gmail", refreshTokenEnc: row.refreshTokenEnc },
      data: { refreshTokenEnc: enc, refreshTokenIv: iv },
    })
  }
  return { token: tokens.accessToken, expiresAt: tokens.expiresAt }
}

// El token se comparte entre páginas y lecturas concurrentes de una misma
// operación. Al reconectar el buzón no queda un token viejo en el proceso.
function authenticatedRequest(mailboxId: string) {
  let pending: ReturnType<typeof renew> | undefined
  return async (path: string, init?: RequestInit) => {
    let current = (pending ??= renew(mailboxId))
    if ((await current).expiresAt <= Date.now() + 60_000) {
      if (current === pending) pending = renew(mailboxId)
      current = pending
    }
    const res = await gmailFetch((await current).token, path, init)
    if (res.status !== 401) return res
    if (current === pending) pending = renew(mailboxId)
    const retry = await gmailFetch((await pending).token, path, init)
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
  listMessagesSince(mailboxId, since, until, senders) {
    return api(mailboxId).listMessagesSince(since, until, senders)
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
