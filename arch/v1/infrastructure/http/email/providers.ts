import type { BankMailProvider } from "../../../domain/finance/email-connection.domain.ts"

export type EmailOAuthModule = {
  isConfigured: () => Promise<boolean>
  authorization: (state: string) => Promise<{
    url: string
    pkceVerifier: string
    secureCookie: boolean
  }>
  exchangeCode: (
    code: string,
    pkceVerifier: string
  ) => Promise<{ refreshToken: string | null; emailAddress: string | null }>
}

export type EmailProviderDefinition = {
  key: string
  name: string
  notConfiguredError: string
  oauth: EmailOAuthModule
  mail: BankMailProvider
}

export type EmailProviderRegistry = readonly EmailProviderDefinition[]

export function emailProviderByKey(
  key: string,
  registry: EmailProviderRegistry
): EmailProviderDefinition {
  const provider = registry.find((p) => p.key === key)
  if (!provider) throw new UnknownEmailProviderError(key)
  return provider
}

export function availableEmailProviders(
  registry: EmailProviderRegistry
): Promise<{ key: string; name: string; configured: boolean }[]> {
  return Promise.all(
    registry.map(async (p) => ({
      key: p.key,
      name: p.name,
      configured: await p.oauth.isConfigured(),
    }))
  )
}

export function makeMailRouter(
  providerKeyOf: (mailboxId: string) => Promise<string>,
  registry: EmailProviderRegistry
): BankMailProvider {
  const resolving = new Map<string, Promise<string>>()
  const keyOf = (mailboxId: string) => {
    const cached = resolving.get(mailboxId)
    if (cached) return cached
    const pending = providerKeyOf(mailboxId).catch((e) => {
      resolving.delete(mailboxId)
      throw e
    })
    resolving.set(mailboxId, pending)
    return pending
  }
  const mailFor = async (mailboxId: string) =>
    emailProviderByKey(await keyOf(mailboxId), registry).mail

  return {
    async listNoticeCandidates(mailboxId, since, until, senders, accepts, guard) {
      const mail = await mailFor(mailboxId)
      if (!mail.listNoticeCandidates)
        throw new Error("El proveedor no admite enumerar avisos antes de leerlos")
      return guard
        ? mail.listNoticeCandidates(mailboxId, since, until, senders, accepts, guard)
        : mail.listNoticeCandidates(mailboxId, since, until, senders, accepts)
    },
    async listTransferMessages(mailboxId, since, until, senders, accepts, guard) {
      const mail = await mailFor(mailboxId)
      if (!mail.listTransferMessages)
        throw new Error("El proveedor no admite buscar transferencias históricas")
      return guard
        ? mail.listTransferMessages(mailboxId, since, until, senders, accepts, guard)
        : mail.listTransferMessages(mailboxId, since, until, senders, accepts)
    },
    async listMessagesSince(mailboxId, since, until, senders, onProgress, accepts, guard) {
      const mail = await mailFor(mailboxId)
      return guard
        ? mail.listMessagesSince(mailboxId, since, until, senders, onProgress, accepts, guard)
        : accepts
        ? mail.listMessagesSince(mailboxId, since, until, senders, onProgress, accepts)
        : mail.listMessagesSince(mailboxId, since, until, senders, onProgress)
    },
    async lastMessageDate(mailboxId, senders, since, until) {
      const mail = await mailFor(mailboxId)
      return mail.lastMessageDate(mailboxId, senders, since, until)
    },
    async startDelta(mailboxId, since) {
      const mail = await mailFor(mailboxId)
      return mail.startDelta(mailboxId, since)
    },
    async runDelta(mailboxId, deltaLink, senders, accepts) {
      const mail = await mailFor(mailboxId)
      return accepts ? mail.runDelta(mailboxId, deltaLink, senders, accepts) : mail.runDelta(mailboxId, deltaLink, senders)
    },
    async fetchMessage(mailboxId, messageId, accepts) {
      const mail = await mailFor(mailboxId)
      return accepts ? mail.fetchMessage(mailboxId, messageId, accepts) : mail.fetchMessage(mailboxId, messageId)
    },
    async ensureSubscription(mailboxId) {
      const mail = await mailFor(mailboxId)
      return mail.ensureSubscription(mailboxId)
    },
    async deleteSubscription(mailboxId) {
      const mail = await mailFor(mailboxId)
      return mail.deleteSubscription(mailboxId)
    },
  }
}

export class UnknownEmailProviderError extends Error {
  constructor(key: string) {
    super(`Proveedor de correo no soportado: ${key}`)
    this.name = "UnknownEmailProviderError"
  }
}
