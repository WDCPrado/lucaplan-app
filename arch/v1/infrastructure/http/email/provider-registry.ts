import type { BankMailProvider } from "../../../domain/finance/email-connection.domain.ts"
import { EmailConnectionNotFoundError } from "../../../domain/finance/email-connection.domain.ts"
import { prisma } from "../../database/prisma/client.ts"
import { gmailMailProvider, gmailPushConfigured } from "../gmail/gmail.provider.ts"
import { gmailOAuth } from "../gmail/gmail-oauth.ts"
import { msgraphMailProvider } from "../outlook/msgraph.provider.ts"
import { outlookOAuth } from "../outlook/outlook-oauth.ts"
import {
  availableEmailProviders,
  emailProviderByKey,
  makeMailRouter,
  type EmailProviderDefinition,
  type EmailProviderRegistry,
} from "./providers.ts"

export const OUTLOOK: EmailProviderDefinition = {
  key: "outlook",
  name: "Outlook",
  notConfiguredError:
    "Outlook no está configurado en el servidor (falta OUTLOOK_CLIENT_ID)",
  oauth: outlookOAuth,
  mail: msgraphMailProvider,
}

export const GMAIL: EmailProviderDefinition = {
  key: "gmail",
  name: "Gmail",
  notConfiguredError: "Gmail requiere GMAIL_CLIENT_ID y GMAIL_CLIENT_SECRET en el servidor",
  oauth: gmailOAuth,
  mail: gmailMailProvider,
}

export const EMAIL_PROVIDER_REGISTRY: EmailProviderRegistry = [OUTLOOK, GMAIL]

export const DEFAULT_EMAIL_PROVIDER = OUTLOOK.key

export function emailProvider(key: string): EmailProviderDefinition {
  return emailProviderByKey(key, EMAIL_PROVIDER_REGISTRY)
}

export function webhookConfigured(provider: string) {
  if (provider === GMAIL.key) return gmailPushConfigured()
  return provider === OUTLOOK.key && Boolean(process.env.OUTLOOK_WEBHOOK_URL?.trim())
}

export function emailProviders() {
  return availableEmailProviders(EMAIL_PROVIDER_REGISTRY)
}

async function providerKeyFromDb(mailboxId: string): Promise<string> {
  const row = await prisma.emailMailbox.findUnique({
    where: { id: mailboxId },
    select: { emailProvider: true },
  })
  if (!row) throw new EmailConnectionNotFoundError()
  return row.emailProvider
}

export function makeEmailMailRouter(): BankMailProvider {
  return makeMailRouter(providerKeyFromDb, EMAIL_PROVIDER_REGISTRY)
}
