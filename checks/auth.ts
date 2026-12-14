// Prueba la composición real y el cliente generado. El adaptador en memoria no
// detecta tablas o campos faltantes tras actualizar los plugins de Better Auth.
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"

const db = new URL(process.env.DATABASE_URL ?? "http://missing")
assert.ok(["postgres:", "postgresql:"].includes(db.protocol))
assert.ok(["localhost", "127.0.0.1"].includes(db.hostname))
assert.equal(db.pathname, "/card_correction_test")
assert.equal(process.env.RAILWAY_ENVIRONMENT_NAME, "lucaplan-pr-1")
process.env.BETTER_AUTH_URL = "https://demo.example.com"
process.env.BETTER_AUTH_SECRET = "solo-pruebas-locales-".repeat(3)
process.env.RAILWAY_PUBLIC_DOMAIN = "demo.example.com"
const { auth } = await import("../arch/v1/infrastructure/auth/auth.ts")
const response = await auth.handler(
  new Request(
    "https://demo.example.com/api/auth/passkey/generate-authenticate-options"
  )
)
assert.equal(response.status, 200)
const options = await response.json()
assert.equal(options.rpId, "demo.example.com")
assert.equal(options.userVerification, "required")
console.log("Better Auth y passkeys compatibles con PostgreSQL")

const { withPluginAuthRequest } =
  await import("../arch/v1/infrastructure/auth/plugin-request.ts")
const origin = process.env.BETTER_AUTH_URL
const resource = origin + "/api/mcp"
const redirect_uri = "https://client.example.com/callback"
const scope = "openid offline_access finance:read"
const call = (path: string, body?: object, cookie = "") =>
  withPluginAuthRequest(() =>
    auth.handler(
      new Request(origin + "/api/auth" + path, {
        method: body ? "POST" : "GET",
        headers: { origin, cookie, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      })
    )
  )
const registration = await call("/oauth2/register", {
  client_name: "Prueba de integración",
  redirect_uris: [redirect_uri],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
  scope,
})
assert.equal(registration.status, 201)
const { client_id } = await registration.json()
const verifier = randomBytes(32).toString("base64url")
const query = new URLSearchParams({
  client_id,
  redirect_uri,
  response_type: "code",
  scope,
  resource,
  state: "test-state",
  code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  code_challenge_method: "S256",
})
const authorization = await call("/oauth2/authorize?" + query)
assert.equal(authorization.status, 302)
const login = new URL(authorization.headers.get("location")!, origin)
assert.equal(login.pathname, "/login")
assert.ok(login.searchParams.has("sig"))
console.log("Autorización MCP con PostgreSQL")
const email = "demo@lucaplan.cl"
const oauth_query = login.searchParams.toString()
const sent = await call("/email-otp/send-verification-otp", {
  email,
  type: "sign-in",
  oauth_query,
})
assert.equal(sent.status, 200)
const signedIn = await call("/sign-in/email-otp", {
  email,
  otp: "000000",
  oauth_query,
})
assert.equal(signedIn.status, 200)
const session = signedIn.headers
  .getSetCookie()
  .map((c) => c.split(";")[0])
  .join("; ")
const consent = new URL((await signedIn.json()).url, origin)
assert.equal(consent.pathname, "/plugin/consent")
const accepted = await call(
  "/oauth2/consent",
  {
    accept: true,
    oauth_query: consent.searchParams.toString(),
  },
  session
)
assert.equal(accepted.status, 200)
const callback = new URL((await accepted.json()).url)
assert.equal(callback.origin + callback.pathname, redirect_uri)
const code = callback.searchParams.get("code")
assert.ok(code)
const { getPluginActor } =
  await import("../arch/v1/infrastructure/auth/plugin-auth.ts")
const token = async (grant: Record<string, string>) => {
  const res = await withPluginAuthRequest(() =>
    auth.handler(
      new Request(origin + "/api/auth/oauth2/token", {
        method: "POST",
        body: new URLSearchParams({ client_id, resource, ...grant }),
      })
    )
  )
  const body = await res.json()
  assert.equal(res.status, 200, body.error_description ?? body.error)
  const actor = await getPluginActor(
    new Headers({ authorization: "Bearer " + body.access_token })
  )
  assert.ok(actor.userId)
  assert.equal(actor.clientId, client_id)
  assert.ok(actor.scopes.includes("finance:read"))
  assert.ok(!actor.scopes.includes("finance:write"))
  assert.ok(body.refresh_token)
  return body.refresh_token
}
const refresh_token = await token({
  grant_type: "authorization_code",
  code,
  code_verifier: verifier,
  redirect_uri,
})
const rotated = await token({ grant_type: "refresh_token", refresh_token })
console.log("Acceso y renovación MCP con PostgreSQL")
const { prisma } =
  await import("../arch/v1/infrastructure/database/prisma/client.ts")
// Better Auth 1.6 no persistía el recurso ni el ID del código de autorización.
await prisma.oAuthRefreshToken.update({
  where: { token: createHash("sha256").update(rotated).digest("base64url") },
  data: { resources: [], authorizationCodeId: null },
})
await token({ grant_type: "refresh_token", refresh_token: rotated })
console.log("Se conserva una conexión MCP previa a la migración")
await prisma.$disconnect()
