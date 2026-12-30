import assert from "node:assert/strict"
import { test, mock } from "node:test"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { isDeepStrictEqual } from "node:util"

process.env.BETTER_AUTH_URL = "https://plugin.example.test"
process.env.BETTER_AUTH_SECRET =
  "plugin-test-only-secret-not-for-production-123456"
process.env.DATABASE_URL = "postgresql://dummy:dummy@127.0.0.1:55454/dummy"
process.env.RAILWAY_ENVIRONMENT_NAME = ""
const scopes = ["finance:read", "bank_notices:read"]
const state = {
  user: { id: "ana", banned: false },
  client: { clientId: "asistente", disabled: false },
  consent: { scopes } as { scopes: string[] } | null,
  revokedAt: null as Date | null,
}
let databaseError: Error | null = null
const database = {
  user: {
    findUnique: async () => {
      if (databaseError) throw databaseError
      return state.user
    },
  },
  oAuthClient: { findUnique: async () => state.client },
  oAuthConsent: { findFirst: async () => state.consent },
  pluginGrantRevocation: {
    findUnique: async () =>
      state.revokedAt ? { revokedAt: state.revokedAt } : null,
  },
  oAuthResource: {
    findFirst: async () => ({
      id: "resource",
      identifier: "https://plugin.example.test/api/mcp",
    }),
  },
}
;(globalThis as unknown as { prisma: unknown }).prisma = database
const { auth } = await import("./auth.ts")
const { getPluginActor, assertPluginActorAuthorized } =
  await import("./plugin-auth.ts")
const { bankNoticesDeps } =
  await import("../plugin/bank-notices.infrastructure.ts")

function restriccionesAutorizacion(permitida: boolean, rechazada: boolean) {
  return permitida !== rechazada
    ? []
    : ["La consulta debe respetar la autorización original vigente"]
}

test("Modelo · la consulta conserva la autorización original y exige que siga vigente", () => {
  if (!isDeepStrictEqual(restriccionesAutorizacion(true, false), []))
    throw new Error("Una conexión vigente permite leer")
  if (
    !isDeepStrictEqual(restriccionesAutorizacion(false, false), [
      "La consulta debe respetar la autorización original vigente",
    ])
  )
    throw new Error("Revocar impide continuar")
})

test("El adaptador revalida el bearer original sin exigir sesión web ni un token persistido", async (t) => {
  const { privateKey, publicKey } = await generateKeyPair("ES256")
  const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "ES256" }
  const issuedAt = Date.now() - 1000
  mock.method(auth.api, "getJwks", async () => ({ keys: [jwk] }))
  t.after(() => mock.restoreAll())
  const token = await new SignJWT({
    azp: "asistente",
    scope: scopes.join(" "),
    plugin_issued_at_ms: issuedAt,
  })
    .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
    .setSubject("ana")
    .setIssuer("https://plugin.example.test/api/auth")
    .setAudience("https://plugin.example.test/api/mcp")
    .setExpirationTime("10m")
    .sign(privateKey)
  const headers = new Headers({ authorization: `Bearer ${token}` })
  const actor = await getPluginActor(headers)
  headers.set("authorization", "Bearer reemplazado")
  const deps = bankNoticesDeps(actor)
  const rechazada = await deps.assertAuthorized().then(
    () => false,
    () => true
  )
  assert.deepEqual(restriccionesAutorizacion(true, rechazada), [])
  assert.deepEqual(Object.keys(actor).sort(), ["clientId", "scopes", "userId"])
  assert.equal(JSON.stringify(actor).includes(token), false)
  for (const cambio of [
    "consentimiento",
    "revocación",
    "usuario bloqueado",
    "cliente deshabilitado",
    "scope retirado",
    "error de base",
  ]) {
    await t.test(cambio, async () => {
      state.consent = { scopes }
      state.revokedAt = null
      state.user.banned = false
      state.client.disabled = false
      if (cambio === "consentimiento") state.consent = null
      if (cambio === "revocación") state.revokedAt = new Date(issuedAt)
      if (cambio === "usuario bloqueado") state.user.banned = true
      if (cambio === "cliente deshabilitado") state.client.disabled = true
      if (cambio === "scope retirado")
        state.consent = { scopes: ["finance:read"] }
      databaseError = cambio === "error de base" ? new Error(token) : null
      let error: unknown
      try {
        await deps.assertAuthorized()
      } catch (caught) {
        error = caught
      }
      assert.deepEqual(
        restriccionesAutorizacion(false, error instanceof Error),
        []
      )
      assert.equal((error as Error).name, "PluginAuthenticationError")
      assert.equal((error as Error).message.includes(token), false)
      databaseError = null
    })
  }
  state.consent = { scopes }
  state.revokedAt = new Date(issuedAt)
  await t.test(
    "Reconectar permite la credencial nueva y mantiene rechazada la original",
    async () => {
      const tokenNuevo = await new SignJWT({
        azp: "asistente",
        scope: scopes.join(" "),
        plugin_issued_at_ms: issuedAt + 1,
      })
        .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
        .setSubject("ana")
        .setIssuer("https://plugin.example.test/api/auth")
        .setAudience("https://plugin.example.test/api/mcp")
        .setExpirationTime("10m")
        .sign(privateKey)
      const nuevo = await getPluginActor(
        new Headers({ authorization: `Bearer ${tokenNuevo}` })
      )
      await assert.doesNotReject(bankNoticesDeps(nuevo).assertAuthorized())
      await assert.rejects(deps.assertAuthorized(), {
        name: "PluginAuthenticationError",
      })
    }
  )
  state.revokedAt = null
  await t.test(
    "El acceso que vence durante la consulta deja de permitir entregas",
    async (st) => {
      st.mock.timers.enable({ apis: ["Date"], now: Date.now() + 601_000 })
      await assert.rejects(deps.assertAuthorized(), {
        name: "PluginAuthenticationError",
      })
    }
  )
  await assert.rejects(assertPluginActorAuthorized({ ...actor }), {
    name: "PluginAuthenticationError",
  })
})
