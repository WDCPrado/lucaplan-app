import { createPkcePair } from "../email/pkce.ts"
import { EmailReauthRequiredError } from "../../../domain/finance/email-connection.domain.ts"
import { integrationDeps } from "../../database/prisma/integration-deps.ts"
import { resolveIntegration } from "../../../application/integration-use-cases/resolve-integration-use-case.ts"

const SCOPES =
  "openid profile email offline_access https://graph.microsoft.com/Mail.Read"

export type OutlookConfig = {
  clientId: string
  clientSecret: string | null
  tenant: string
  redirectUri: string
  webhookUrl: string | null
}

export async function outlookConfig(): Promise<OutlookConfig> {
  const env = integrationDeps.env
  const clientId = await resolveIntegration(integrationDeps, "OUTLOOK_CLIENT_ID")
  if (!clientId)
    throw new Error(
      "Falta OUTLOOK_CLIENT_ID (registro de app en Microsoft Entra)"
    )
  const base = env.BETTER_AUTH_URL ?? "http://localhost:3000"
  return {
    clientId,
    clientSecret: await resolveIntegration(integrationDeps, "OUTLOOK_CLIENT_SECRET"),
    tenant: (await resolveIntegration(integrationDeps, "OUTLOOK_TENANT")) ?? "consumers",
    redirectUri:
      env.OUTLOOK_REDIRECT_URI || `${base}/api/email-connection/callback`,
    webhookUrl: env.OUTLOOK_WEBHOOK_URL || null,
  }
}

export async function isOutlookConfigured(): Promise<boolean> {
  return (await resolveIntegration(integrationDeps, "OUTLOOK_CLIENT_ID")) !== null
}

export function buildAuthorizeUrl(
  cfg: OutlookConfig,
  state: string,
  challenge: string
): string {
  const url = new URL(
    `https://login.microsoftonline.com/${cfg.tenant}/oauth2/v2.0/authorize`
  )
  url.searchParams.set("client_id", cfg.clientId)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("redirect_uri", cfg.redirectUri)
  url.searchParams.set("response_mode", "query")
  url.searchParams.set("scope", SCOPES)
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", challenge)
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("prompt", "select_account")
  return url.toString()
}


export type TokenSet = {
  accessToken: string
  refreshToken: string | null
  expiresAt: Date
  idToken: string | null
}

async function tokenRequest(
  cfg: OutlookConfig,
  params: Record<string, string>
): Promise<TokenSet> {
  const body = new URLSearchParams({ client_id: cfg.clientId, ...params })
  if (cfg.clientSecret) body.set("client_secret", cfg.clientSecret)
  const res = await fetch(
    `https://login.microsoftonline.com/${cfg.tenant}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    }
  )
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    id_token?: string
    error?: string
    error_description?: string
  }
  if (!res.ok || !data.access_token) {
    if (data.error === "invalid_grant" || data.error === "interaction_required")
      throw new EmailReauthRequiredError()
    throw new Error(
      `Token de Microsoft rechazado (${res.status}): ${data.error ?? "error desconocido"}`
    )
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: new Date(Date.now() + (data.expires_in ?? 3600) * 1000),
    idToken: data.id_token ?? null,
  }
}

export function exchangeCodeForTokens(
  cfg: OutlookConfig,
  code: string,
  pkceVerifier: string
): Promise<TokenSet> {
  return tokenRequest(cfg, {
    grant_type: "authorization_code",
    code,
    redirect_uri: cfg.redirectUri,
    code_verifier: pkceVerifier,
  })
}

export function refreshTokens(
  cfg: OutlookConfig,
  refreshToken: string
): Promise<TokenSet> {
  return tokenRequest(cfg, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    scope: SCOPES,
  })
}

export function emailFromIdToken(idToken: string | null): string | null {
  if (!idToken) return null
  const parts = idToken.split(".")
  if (parts.length < 2) return null
  try {
    const payload = JSON.parse(
      Buffer.from(
        parts[1].replace(/-/g, "+").replace(/_/g, "/"),
        "base64"
      ).toString("utf8")
    )
    return payload.email ?? payload.preferred_username ?? null
  } catch {
    return null
  }
}


export const outlookOAuth = {
  isConfigured: isOutlookConfigured,

  async authorization(state: string) {
    const cfg = await outlookConfig()
    const { verifier, challenge } = createPkcePair()
    return {
      url: buildAuthorizeUrl(cfg, state, challenge),
      pkceVerifier: verifier,
      secureCookie: cfg.redirectUri.startsWith("https"),
    }
  },

  async exchangeCode(code: string, pkceVerifier: string) {
    const tokens = await exchangeCodeForTokens(
      await outlookConfig(),
      code,
      pkceVerifier
    )
    return {
      refreshToken: tokens.refreshToken,
      emailAddress: emailFromIdToken(tokens.idToken),
    }
  },
}
