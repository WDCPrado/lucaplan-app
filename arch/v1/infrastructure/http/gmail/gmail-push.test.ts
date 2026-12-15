import test from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { generateKeyPair, SignJWT } from "jose"

const audience = "https://example.test/api/email-connection/webhook/gmail"
const account = "push@example.iam.gserviceaccount.com"
const issuer = "https://accounts.google.com"
const subscription = "projects/demo/subscriptions/gmail"
const { publicKey, privateKey } = await generateKeyPair("RS256")
const now = Date.parse("2026-12-10T12:00:00Z")
const claims = {
  email: account,
  email_verified: true,
  iss: issuer,
  aud: audience,
  exp: now / 1000 + 1,
}
const cases = [
  ["firma y cuenta de servicio válidas", {}, 204],
  ["audiencia ajena", { aud: "https://otro.test" }, 401],
  ["cuenta de servicio ajena", { email: "otra@example.test" }, 401],
  ["identidad sin verificar", { email_verified: false }, 401],
  ["emisor ajeno", { iss: "https://otro.test" }, 401],
  ["token vencido hace un segundo", { exp: now / 1000 - 1 }, 401],
  ["vence en este segundo", { exp: now / 1000 }, 401],
  ["token sin caducidad", { exp: undefined }, 401],
] as const

function restriccionesPush({
  status,
  reads,
}: {
  status: number
  reads: string[]
}) {
  return reads.length && status !== 204
    ? ["Se consultó correo sin autorización"]
    : []
}

test("Modelo · solo un aviso autorizado puede consultar el buzón", () => {
  if (
    !isDeepStrictEqual(restriccionesPush({ status: 204, reads: ["demo"] }), [])
  )
    throw new Error("Aviso válido")
  if (
    !isDeepStrictEqual(restriccionesPush({ status: 401, reads: ["demo"] }), [
      "Se consultó correo sin autorización",
    ])
  )
    throw new Error("Aviso sin permiso")
})

async function deliver(
  overrides: object,
  options: { invalidSignature?: boolean; sub?: string; fail?: boolean } = {}
) {
  const { handleGmailPush } = await import("./gmail-push.ts")
  const key = options.invalidSignature
    ? (await generateKeyPair("RS256")).privateKey
    : privateKey
  const jwt = await new SignJWT({ ...claims, ...overrides })
    .setProtectedHeader({ alg: "RS256" })
    .sign(key)
  const data = Buffer.from(
    JSON.stringify({ emailAddress: "Demo@example.test", historyId: "987" })
  ).toString("base64")
  const reads: string[] = []
  const response = await handleGmailPush(
    new Request(audience, {
      method: "POST",
      headers: { authorization: "Bearer " + jwt },
      body: JSON.stringify({
        subscription: options.sub ?? subscription,
        message: { data },
      }),
    }),
    {
      audience,
      account,
      subscription,
      key: publicKey,
      sync: async (address: string) => {
        if (options.fail) throw new Error("fallo transitorio")
        reads.push(address)
      },
    }
  )
  return { status: response.status, reads }
}

for (const [name, overrides, expected] of cases) {
  test("Gmail · " + name, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now })
    const result = await deliver(overrides)
    const { status, reads } = result
    assert.deepEqual(restriccionesPush(result), [])
    assert.equal(status, expected)
    assert.deepEqual(reads, expected === 204 ? ["demo@example.test"] : [])
  })
}
test("Gmail · otra firma y otra suscripción no consultan correos", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now })
  assert.deepEqual(await deliver({}, { invalidSignature: true }), {
    status: 401,
    reads: [],
  })
  assert.deepEqual(await deliver({}, { sub: "otra" }), {
    status: 403,
    reads: [],
  })
})
test("Gmail · si el procesamiento falla se pide reintento a Pub/Sub", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now })
  assert.deepEqual(await deliver({}, { fail: true }), {
    status: 503,
    reads: [],
  })
})
