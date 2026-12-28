import { after } from "next/server"
import { withLockWaiting } from "@/arch/shared/mutex"
import { cookies } from "next/headers"
import { sessionGateway } from "@/arch/v1/infrastructure/auth/session.gateway"
import { OAuthStateError } from "@/arch/v1/domain/finance/email-connection.domain"
import {
  addBankLink,
  assertReading,
  connectMailbox,
  syncMailbox,
} from "@/arch/v1/application/finance-use-cases/email-connection-use-cases"
import {
  connectionMethodRepository,
  makeEmailConnectionDeps,
  emailBankLinkRepository,
  emailMailboxRepository,
} from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"
import {
  LEGACY_PKCE_COOKIE,
  PKCE_COOKIE,
  PKCE_COOKIE_PATH,
  verifyOAuthState,
} from "@/arch/v1/infrastructure/http/email/oauth-state"
import {
  DEFAULT_EMAIL_PROVIDER,
  emailProvider,
} from "@/arch/v1/infrastructure/http/email/provider-registry"

function redirectTo(req: Request, params: Record<string, string>): Response {
  const base = process.env.BETTER_AUTH_URL ?? new URL(req.url).origin
  const url = new URL("/dashboard", base)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  return Response.redirect(url, 302)
}

export async function GET(req: Request) {
  const actor = await sessionGateway.getActor(req.headers)
  if (!actor) return redirectTo(req, { outlook: "error", reason: "session" })
  const userId = actor.userId

  const sp = new URL(req.url).searchParams
  const code = sp.get("code")
  const state = sp.get("state")
  if (sp.get("error") || !code || !state)
    return redirectTo(req, { outlook: "error", reason: "denied" })

  const cookieStore = await cookies()
  const verifier =
    cookieStore.get(PKCE_COOKIE)?.value ??
    cookieStore.get(LEGACY_PKCE_COOKIE)?.value
  for (const name of [PKCE_COOKIE, LEGACY_PKCE_COOKIE])
    cookieStore.delete({ name, path: PKCE_COOKIE_PATH })
  if (!verifier) return redirectTo(req, { outlook: "error", reason: "state" })

  try {
    const intent = verifyOAuthState(state, userId)
    await assertReading(makeEmailConnectionDeps(), userId)
    const provider = emailProvider(intent.provider ?? DEFAULT_EMAIL_PROVIDER)
    const { refreshToken, emailAddress } = await provider.oauth.exchangeCode(
      code,
      verifier
    )
    if (!refreshToken)
      return redirectTo(req, { outlook: "error", reason: "no_refresh_token" })
    const deps = {
      mailboxes: emailMailboxRepository,
      links: emailBankLinkRepository,
      methods: connectionMethodRepository,
    }
    const { mailbox } = await connectMailbox(deps, userId, {
      emailProvider: provider.key,
      emailAddress: emailAddress ?? `cuenta ${provider.name}`,
      refreshToken,
    })

    if (!intent.bankProvider) {
      after(async () => {
        const deps = makeEmailConnectionDeps()
        await withLockWaiting(`email:${userId}`, () => syncMailbox(deps, mailbox.id))
          .catch(() => {})
      })
      return redirectTo(req, { outlook: "reconnected" })
    }

    const existing = await emailBankLinkRepository.listByMailbox(mailbox.id)
    const already = existing.find((l) => l.bankProvider === intent.bankProvider)
    if (already)
      return redirectTo(req, {
        outlook: already.bankId ? "reconnected" : "setup",
        link: already.id,
      })

    const link = await addBankLink(deps, userId, {
      mailboxId: mailbox.id,
      bankProvider: intent.bankProvider,
      label: intent.label,
    })
    return redirectTo(req, { outlook: "setup", link: link.id })
  } catch (e) {
    if (e instanceof OAuthStateError)
      return redirectTo(req, { outlook: "error", reason: "state" })
    const name = (e as Error).name
    if (name === "ReadingPausedError")
      return redirectTo(req, { outlook: "error", reason: "deletion" })
    if (name === "UnknownEmailProviderError")
      return redirectTo(req, { outlook: "error", reason: "provider" })
    if (name === "ConnectionMethodConflictError")
      return redirectTo(req, { outlook: "error", reason: "method" })
    if (name === "BankLabelRequiredError")
      return redirectTo(req, { outlook: "error", reason: "label" })
    if (name === "BankAlreadyLinkedError")
      return redirectTo(req, { outlook: "error", reason: "duplicate" })
    console.error("[email-connection] callback OAuth falló:", name)
    return redirectTo(req, { outlook: "error", reason: "exchange" })
  }
}
