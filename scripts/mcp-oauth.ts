import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { auth } from "../arch/v1/infrastructure/auth/auth.ts"
import { withPluginAuthRequest } from "../arch/v1/infrastructure/auth/plugin-request.ts"

export async function conectarAsistente(
  origin: string, email: string, pide: string, acepta?: string, registrado?: string
) {
  const resource = `${origin}/api/mcp`
  const redirect_uri = "https://client.example.com/callback"
  const post = (path: string, body?: object, cookie = "") => withPluginAuthRequest(() => auth.handler(new Request(`${origin}/api/auth${path}`, {
    method: body ? "POST" : "GET", headers: { origin, cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  })))
  const client_id: string = registrado ?? (await (await post("/oauth2/register", {
    client_name: "Asistente de prueba", redirect_uris: [redirect_uri], grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"], token_endpoint_auth_method: "none", scope: pide,
  })).json()).client_id
  const verifier = randomBytes(32).toString("base64url")
  const authorization = await post("/oauth2/authorize?" + new URLSearchParams({
    client_id, redirect_uri, response_type: "code", scope: pide, resource, state: "s",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  }))
  const oauth_query = new URL(authorization.headers.get("location")!, origin).searchParams.toString()
  assert.equal((await post("/email-otp/send-verification-otp", { email, type: "sign-in", oauth_query })).status, 200)
  const signedIn = await post("/sign-in/email-otp", { email, otp: "000000", oauth_query })
  const session = signedIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ")
  const consent = new URL((await signedIn.json()).url, origin)
  const accepted = await post("/oauth2/consent", { accept: true, oauth_query: consent.searchParams.toString(), ...(acepta && { scope: acepta }) }, session)
  assert.equal(accepted.status, 200)
  const code = new URL((await accepted.json()).url).searchParams.get("code")!
  const res = await withPluginAuthRequest(() => auth.handler(new Request(`${origin}/api/auth/oauth2/token`, {
    method: "POST", body: new URLSearchParams({ client_id, resource, grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri }),
  })))
  const body = await res.json()
  assert.equal(res.status, 200, body.error_description ?? body.error)
  return { client_id, token: body.access_token as string }
}
