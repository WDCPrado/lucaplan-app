import { randomBytes, timingSafeEqual } from "node:crypto"
import { OAuthStateError } from "../../../domain/finance/email-connection.domain.ts"
import { deriveVerifier, EMAIL_PURPOSE } from "../../crypto/secret-crypto.ts"

const STATE_TTL_MS = 10 * 60 * 1000

export const PKCE_COOKIE = "email_pkce"

export const LEGACY_PKCE_COOKIE = "outlook_pkce"

export const PKCE_COOKIE_PATH = "/api/email-connection"

const STATE_PURPOSE = `${EMAIL_PURPOSE}:oauth-state`

function b64url(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

export type OAuthIntent = {
  provider?: string
  bankProvider?: string
  label?: string | null
}

export function signOAuthState(
  userId: string,
  intent: OAuthIntent = {},
  now = new Date()
): string {
  const payload = b64url(
    Buffer.from(
      JSON.stringify({
        u: userId,
        e: now.getTime() + STATE_TTL_MS,
        n: b64url(randomBytes(8)),
        p: intent.provider,
        b: intent.bankProvider,
        l: intent.label ?? undefined,
      })
    )
  )
  return `${payload}.${deriveVerifier(STATE_PURPOSE, payload)}`
}

export function verifyOAuthState(
  state: string,
  userId: string,
  now = new Date()
): OAuthIntent {
  const [payload, sig] = state.split(".")
  const expected = payload ? deriveVerifier(STATE_PURPOSE, payload) : ""
  if (
    !payload ||
    !sig ||
    sig.length !== expected.length ||
    !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    throw new OAuthStateError()
  }
  let decoded: { u?: string; e?: number; p?: string; b?: string; l?: string }
  try {
    decoded = JSON.parse(
      Buffer.from(
        payload.replace(/-/g, "+").replace(/_/g, "/"),
        "base64"
      ).toString("utf8")
    )
  } catch {
    throw new OAuthStateError()
  }
  if (
    decoded.u !== userId ||
    typeof decoded.e !== "number" ||
    decoded.e < now.getTime()
  )
    throw new OAuthStateError()
  return {
    provider: decoded.p,
    bankProvider: decoded.b,
    label: decoded.l ?? null,
  }
}
