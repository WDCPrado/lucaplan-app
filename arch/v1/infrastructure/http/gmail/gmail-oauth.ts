import {
  isGmailConfigured,
  resolveIntegration,
} from "../../../application/integration-use-cases/resolve-integration-use-case.ts"
import { EmailReauthRequiredError } from "../../../domain/finance/email-connection.domain.ts"
import { gmailRedirectUri } from "../../../domain/integrations/integrations.domain.ts"
import { integrationDeps } from "../../database/prisma/integration-deps.ts"
import { createPkcePair } from "../email/pkce.ts"
import type { EmailOAuthModule } from "../email/providers.ts"
import { gmailJson } from "./gmail-api.ts"

const READ_ONLY = "https://www.googleapis.com/auth/gmail.readonly"
const TIMEOUT_MS = 30_000

async function credentials() {
  const [clientId, clientSecret] = await Promise.all([
    resolveIntegration(integrationDeps, "GMAIL_CLIENT_ID"),
    resolveIntegration(integrationDeps, "GMAIL_CLIENT_SECRET"),
  ])
  if (!clientId || !clientSecret) throw new Error("Faltan credenciales de Gmail")
  return { clientId, clientSecret }
}

async function tokenRequest(params: Record<string, string>) {
  const { clientId, clientSecret } = await credentials()
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
  })
  const data = await response.json().catch(() => null)
  if (data?.error === "invalid_grant") throw new EmailReauthRequiredError()
  if (!response.ok || typeof data?.access_token !== "string" || !data.access_token)
    throw new Error(`Google rechazó la autorización (${response.status})`)
  // El alcance solicitado no prueba cuál otorgó Google, también al renovar.
  if (typeof data.scope !== "string" || data.scope.trim() !== READ_ONLY)
    throw new EmailReauthRequiredError()
  return {
    accessToken: data.access_token as string,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token as string : null,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  }
}

export function refreshTokens(refreshToken: string) {
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken })
}

export function gmailFetch(token: string, path: string, init: RequestInit = {}) {
  return fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
}

export const gmailOAuth: EmailOAuthModule = {
  isConfigured: () => isGmailConfigured(integrationDeps),

  async authorization(state) {
    const { clientId } = await credentials()
    const redirectUri = gmailRedirectUri(integrationDeps.env)
    const { verifier, challenge } = createPkcePair()
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth")
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: READ_ONLY,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent select_account",
    }).toString()
    return {
      url: url.toString(),
      pkceVerifier: verifier,
      secureCookie: redirectUri.startsWith("https:"),
    }
  },

  async exchangeCode(code, pkceVerifier) {
    const { accessToken, refreshToken } = await tokenRequest({
      grant_type: "authorization_code",
      code,
      code_verifier: pkceVerifier,
      redirect_uri: gmailRedirectUri(integrationDeps.env),
    })
    if (!refreshToken) return { refreshToken: null, emailAddress: null }
    // El perfil de Gmail está incluido en el permiso de lectura.
    const profile = await gmailJson<{ emailAddress?: string }>(await gmailFetch(accessToken, "profile"))
    const emailAddress = profile.emailAddress?.trim().toLowerCase()
    if (!emailAddress || !/^[^@\s]+@[^@\s]+$/.test(emailAddress))
      throw new Error("Gmail no entregó la dirección del buzón")
    return { refreshToken, emailAddress }
  },
}
