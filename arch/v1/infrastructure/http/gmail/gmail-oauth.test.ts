import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import test, { type TestContext } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { EmailConnectionNotFoundError, EmailReauthRequiredError } from "../../../domain/finance/email-connection.domain.ts"
import { EMAIL_PURPOSE, decryptSecret, encryptSecret } from "../../crypto/secret-crypto.ts"
import { prisma } from "../../database/prisma/client.ts"
import { msgraphMailProvider } from "../outlook/msgraph.provider.ts"
import { gmailOAuth, refreshTokens } from "./gmail-oauth.ts"
import { gmailMailProvider, gmailPushConfigured } from "./gmail.provider.ts"

const lectura = "https://www.googleapis.com/auth/gmail.readonly"
const escritura = "https://www.googleapis.com/auth/gmail.modify"

type Consulta = { where: Record<string, string>; data: Record<string, string> }

function simularBuzones(t: TestContext, mocks: Record<string, (args: Consulta) => Promise<unknown>>) {
  const repo = prisma.emailMailbox as unknown as typeof mocks
  for (const [key, mock] of Object.entries(mocks)) {
    const original = repo[key]
    repo[key] = mock
    t.after(() => { repo[key] = original })
  }
}

function entorno(t: TestContext, env: Record<string, string>) {
  const anterior = { ...process.env }
  Object.assign(process.env, env)
  t.after(() => {
    for (const key of Object.keys(env)) {
      if (anterior[key] === undefined) delete process.env[key]
      else process.env[key] = anterior[key]
    }
  })
}

function restriccionesPermisos(permitido: boolean, aceptado: boolean) {
  if (permitido === aceptado) return []
  return [permitido ? "Se rechazó la lectura" : "Se aceptó un permiso no autorizado"]
}

test("Modelo · Gmail solo puede recibir acceso de lectura al correo", () => {
  if (!isDeepStrictEqual(restriccionesPermisos(true, true), []))
    throw new Error("La lectura basta")
  if (!isDeepStrictEqual(restriccionesPermisos(false, true), ["Se aceptó un permiso no autorizado"]))
    throw new Error("No se permite escribir")
})

test("Gmail exige solo lectura al conectar y renovar, incluso si Google concede permisos extra", async (t) => {
  entorno(t, { GMAIL_CLIENT_ID: "app", GMAIL_CLIENT_SECRET: "secreto" })
  const { url, pkceVerifier } = await gmailOAuth.authorization("estado")
  const params = new URL(url).searchParams
  let scope: string | undefined
  let perfiles = 0
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token") {
      const body = init.body as URLSearchParams
      if (body.has("code")) assert.equal(body.get("code_verifier"), pkceVerifier)
      return Response.json({ access_token: "acceso", refresh_token: "renovación", scope })
    }
    assert.equal(url, "https://gmail.googleapis.com/gmail/v1/users/me/profile")
    perfiles++
    return Response.json({ emailAddress: "Cuenta@example.test" })
  })
  for (const [concedido, permitido] of [
    [lectura, true], [escritura, false], [lectura + " " + escritura, false],
    ["", false], [undefined, false],
  ] as const) {
    scope = concedido
    const resultados = await Promise.allSettled([
      gmailOAuth.exchangeCode("código", pkceVerifier),
      refreshTokens("renovación"),
    ])
    const permisos = resultados.map(r => r.status === "fulfilled")
    assert.deepEqual(restriccionesPermisos(permitido, permisos.every(Boolean)), [])
    for (const r of resultados) {
      assert.deepEqual(restriccionesPermisos(permitido, r.status === "fulfilled"), [])
      if (r.status === "rejected") assert.ok(r.reason instanceof EmailReauthRequiredError)
    }
  }
  assert.equal(params.get("scope"), lectura)
  assert.equal(params.get("access_type"), "offline")
  assert.equal(params.get("code_challenge_method"), "S256")
  assert.equal(params.get("code_challenge"), createHash("sha256").update(pkceVerifier).digest("base64url"))

  assert.equal(perfiles, 1)
})

test("Sin tema Gmail queda manual y con avisos incompletos nunca intenta activarlos", async (t) => {
  const requisitos = ["GMAIL_WEBHOOK_URL", "GMAIL_PUSH_SERVICE_ACCOUNT", "GMAIL_PUBSUB_SUBSCRIPTION"]
  entorno(t, {
    GMAIL_PUBSUB_TOPIC: "",
    GMAIL_WEBHOOK_URL: "https://app.example.test/webhook",
    GMAIL_PUSH_SERVICE_ACCOUNT: "avisos@example.test",
    GMAIL_PUBSUB_SUBSCRIPTION: "projects/demo/subscriptions/avisos",
  })
  const consultar = t.mock.fn(async () => null)
  simularBuzones(t, { findUnique: consultar })
  assert.equal(gmailPushConfigured(), false)
  assert.equal(await gmailMailProvider.ensureSubscription("demo"), null)
  process.env.GMAIL_PUBSUB_TOPIC = "projects/demo/topics/avisos"
  assert.equal(gmailPushConfigured(), true)
  for (const key of requisitos) {
    const original = process.env[key]!
    process.env[key] = " "
    assert.equal(gmailPushConfigured(), false)
    await assert.rejects(gmailMailProvider.ensureSubscription("demo"), /configuración/i)
    process.env[key] = original
  }
  assert.equal(consultar.mock.callCount(), 0)
})

function restriccionesBaja(autorizado: boolean, lecturas: string[]) {
  return !autorizado && lecturas.length ? ["Se siguió leyendo el buzón sin autorización"] : []
}

test("Modelo · la baja o reconexión de Gmail impide iniciar más lecturas con el permiso anterior", () => {
  if (!isDeepStrictEqual(restriccionesBaja(true, ["full"]), []))
    throw new Error("Se puede leer con autorización vigente")
  if (!isDeepStrictEqual(restriccionesBaja(false, []), []))
    throw new Error("La baja detiene la descarga")
  if (!isDeepStrictEqual(restriccionesBaja(false, ["full"]), ["Se siguió leyendo el buzón sin autorización"]))
    throw new Error("Una descarga después de la baja ya es demasiado")
})

for (const [escenario, momento, cambio] of [
  ["Al desconectar Gmail durante el canje no se consulta el historial", "canje", "baja"],
  ["Al reconectar Gmail durante el canje se descarta la renovación anterior", "canje", "reconexión"],
  ["Al desconectar Gmail tras revisar remitentes no se descarga ningún cuerpo", "metadata", "baja"],
  ["Al reconectar Gmail tras revisar remitentes el escaneo anterior se interrumpe", "metadata", "reconexión"],
  ["Al desconectar Gmail entre lotes se detienen las descargas pendientes", "full", "baja"],
  ["Una renovación propia de Gmail permite leer todos los avisos con una consulta por lote", "canje", "renovación"],
] as const) {
  test(escenario, async (t) => {
    entorno(t, {
      GMAIL_CLIENT_ID: "app", GMAIL_CLIENT_SECRET: "secreto",
      BANCOCHILE_ENC_KEY: randomBytes(32).toString("base64"),
    })
    function buzon() {
      const { enc, iv } = encryptSecret("permiso", EMAIL_PURPOSE)
      return { id: "correo", emailProvider: "gmail", refreshTokenEnc: enc, refreshTokenIv: iv }
    }
    let fila: ReturnType<typeof buzon> | null = buzon()
    const coincide = (where: Consulta["where"]) =>
      Object.entries(where).every(([key, value]) => fila?.[key as keyof ReturnType<typeof buzon>] === value)
    let consultas = 0
    simularBuzones(t, {
      findUnique: async ({ where }) => {
        consultas++
        return coincide(where) ? fila : null
      },
      updateMany: async ({ where, data }) => {
        if (!fila || !coincide(where)) return { count: 0 }
        fila = { ...fila, ...data }
        return { count: 1 }
      },
    })
    const banco = "avisos@banco.test"
    const avisos = Array.from({ length: 6 }, (_, i) => ({ message: { id: String(i + 1) } }))
    const lecturas: string[] = []
    let corte: number | undefined
    function cambiarPermiso() {
      corte = lecturas.length
      fila = cambio === "baja" ? null : buzon()
    }
    t.mock.method(globalThis, "fetch", async (url: string) => {
      const { pathname, searchParams } = new URL(url)
      const formato = searchParams.get("format") ?? pathname
      lecturas.push(formato)
      if (pathname === "/token") {
        if (momento === "canje" && cambio !== "renovación") cambiarPermiso()
        return Response.json({
          access_token: "acceso", scope: lectura,
          refresh_token: momento === "canje" && cambio !== "baja" ? "renovado" : undefined,
        })
      }
      if (pathname.endsWith("/history"))
        return Response.json({ history: [{ messagesAdded: avisos }], historyId: "42" })
      const id = pathname.split("/").at(-1)
      if (formato === momento && id === (momento === "metadata" ? "6" : "5")) cambiarPermiso()
      return Response.json({
        id, labelIds: ["INBOX"], internalDate: "1782900000000",
        payload: {
          headers: [{ name: "From", value: banco }],
          mimeType: "text/plain", body: { data: Buffer.from("cargo").toString("base64url") },
        },
      })
    })
    const [resultado] = await Promise.allSettled([gmailMailProvider.runDelta("correo", "41", [banco])])
    const posteriores = lecturas.slice(corte ?? lecturas.length)
    assert.deepEqual(restriccionesBaja(corte === undefined, posteriores), [], JSON.stringify(posteriores))
    if (cambio === "renovación") {
      assert.equal(resultado.status, "fulfilled")
      assert.equal(resultado.value.messages.length, 6)
      assert.equal(consultas, 5)
      assert.equal(decryptSecret(fila.refreshTokenEnc, fila.refreshTokenIv, EMAIL_PURPOSE), "renovado")
    } else {
      assert.notEqual(corte, undefined)
      assert.equal(resultado.status, "rejected")
      assert.ok(resultado.reason instanceof EmailConnectionNotFoundError)
    }
  })
}

test("Una renovación tardía de Outlook no pisa ni usa la autorización de Gmail tras reconectar", async (t) => {
  entorno(t, {
    OUTLOOK_CLIENT_ID: "app", OUTLOOK_CLIENT_SECRET: "secreto", OUTLOOK_TENANT: "consumers",
    BANCOCHILE_ENC_KEY: randomBytes(32).toString("base64"),
  })
  function buzon(provider: string) {
    const { enc, iv } = encryptSecret(provider, EMAIL_PURPOSE)
    return { id: "reconexión", emailProvider: provider, refreshTokenEnc: enc, refreshTokenIv: iv }
  }
  let fila = buzon("outlook")
  const coincide = (where: Record<string, string>) =>
    Object.entries(where).every(([key, value]) => fila[key as keyof typeof fila] === value)
  simularBuzones(t, {
    findUnique: async ({ where }) => coincide(where) ? fila : null,
    update: async ({ where, data }) => {
      if (!coincide(where)) throw new Error("Cambió la autorización")
      fila = { ...fila, ...data }
      return fila
    },
  })
  let canjes = 0
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("https://login.microsoftonline.com/")) {
      canjes++
      assert.equal((init.body as URLSearchParams).get("refresh_token"), "outlook")
      fila = buzon("gmail")
      return Response.json({ access_token: "anterior", refresh_token: "rotado" })
    }
    return Response.json({ value: [] })
  })
  const leer = () => msgraphMailProvider.listMessagesSince(fila.id, new Date("2026-07-01T00:00:00Z"))
  await assert.rejects(leer())
  assert.equal(decryptSecret(fila.refreshTokenEnc, fila.refreshTokenIv, EMAIL_PURPOSE), "gmail")
  await assert.rejects(leer())
  assert.equal(canjes, 1)
})

function restriccionesSeguimiento(mailboxId: string, expiracion: number, real: { subscriptionId: string; expiresAt: Date } | null) {
  const errores = []
  if (real?.subscriptionId !== `gmail:mailbox:${mailboxId}`) errores.push("El seguimiento no identifica el alcance del buzón")
  if (!real || +real.expiresAt !== expiracion) errores.push("Cambió el vencimiento entregado por Gmail")
  return errores
}

test("Modelo · la renovación conserva el buzón, el alcance y el vencimiento de Gmail", () => {
  if (!isDeepStrictEqual(restriccionesSeguimiento("demo", 1000, { subscriptionId: "gmail:mailbox:demo", expiresAt: new Date(1000) }), []))
    throw new Error("Se conserva el seguimiento renovado")
  if (!isDeepStrictEqual(restriccionesSeguimiento("demo", 1000, { subscriptionId: "gmail:otro", expiresAt: new Date(2000) }), ["El seguimiento no identifica el alcance del buzón", "Cambió el vencimiento entregado por Gmail"]))
    throw new Error("Cambiar el buzón o su vencimiento invalida la renovación")
})

test("Al renovar Gmail identifica el seguimiento del buzón completo con su nuevo prefijo", async (t) => {
  entorno(t, {
    GMAIL_CLIENT_ID: "app", GMAIL_CLIENT_SECRET: "secreto",
    BANCOCHILE_ENC_KEY: randomBytes(32).toString("base64"),
    GMAIL_PUBSUB_TOPIC: "projects/demo/topics/avisos",
    GMAIL_WEBHOOK_URL: "https://app.example.test/webhook",
    GMAIL_PUSH_SERVICE_ACCOUNT: "avisos@example.test",
    GMAIL_PUBSUB_SUBSCRIPTION: "projects/demo/subscriptions/avisos",
  })
  const { enc, iv } = encryptSecret("permiso", EMAIL_PURPOSE)
  simularBuzones(t, { findUnique: async () => ({ refreshTokenEnc: enc, refreshTokenIv: iv }) })
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "https://oauth2.googleapis.com/token")
      return Response.json({ access_token: "acceso", scope: lectura, expires_in: 3600 })
    assert.equal(url, "https://gmail.googleapis.com/gmail/v1/users/me/watch")
    return Response.json({ historyId: "200", expiration: "1800000000000" })
  })
  const result = await gmailMailProvider.ensureSubscription("demo")
  assert.deepEqual(restriccionesSeguimiento("demo", 1800000000000, result), [])
  assert.deepEqual(result, {
    subscriptionId: "gmail:mailbox:demo",
    expiresAt: new Date(1800000000000),
  })
})
