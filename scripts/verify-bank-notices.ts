// La consulta de avisos del banco por su entrada real: OAuth, consentimiento, POST /api/mcp y
// PostgreSQL, con un Gmail ficticio (WDC-259). Usa la base local de checks/auth.ts, ya sembrada.
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"

const db = new URL(process.env.DATABASE_URL ?? "http://missing")
assert.ok(["localhost", "127.0.0.1"].includes(db.hostname) && db.pathname === "/card_correction_test", "usa la base local aislada")
assert.equal(process.env.RAILWAY_ENVIRONMENT_NAME, "lucaplan-pr-1")
const origin = "https://demo.example.com"
Object.assign(process.env, {
  BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "solo-pruebas-locales-".repeat(3), RAILWAY_PUBLIC_DOMAIN: "demo.example.com",
  BANCOCHILE_ENC_KEY: "solo-pruebas-locales-".repeat(3), GMAIL_CLIENT_ID: "cliente-ficticio", GMAIL_CLIENT_SECRET: "ficticio",
})

// --- Gmail ficticio: cada permiso abre un solo buzón ---
const dia = (n: number) => new Date(Date.now() - n * 86_400_000)
const civil = (d: Date) => d.toISOString().slice(0, 10)
const abono = (id: string, de: string, monto: string) => ({
  id, labelIds: ["INBOX"], internalDate: String(+dia(2)),
  payload: {
    mimeType: "text/html",
    headers: [
      { name: "From", value: "MACH <noreply@somosmach.com>" }, { name: "Subject", value: `Recibiste una transferencia de ${de}` },
      { name: "Message-ID", value: `<${id}@example.test>` },
    ],
    body: { data: Buffer.from(`<p>Acabas de recibir una transferencia de ${de}.</p><table><tr><td>RUT</td><td>11.111.111-1</td></tr><tr><td>Monto</td><td>${monto}</td></tr></table>`).toString("base64url") },
  },
})
const buzones: Record<string, ReturnType<typeof abono>[]> = {
  "permiso-demo": [abono("d1", "Clienta Demo", "$120.000"), abono("d2", "Clienta Demo", "$30.000"),
    { ...abono("d3", "Falsa", "$1"), payload: { ...abono("d3", "Falsa", "$1").payload, headers: [{ name: "From", value: '"noreply@somosmach.com" <estafa@example.test>' }] } }],
  "permiso-otra": [abono("o1", "Pagador Ajeno", "$999.000")],
}
const usados = new Set<string>()
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname === "oauth2.googleapis.com") {
    const permiso = new URLSearchParams(String(init?.body)).get("refresh_token")!
    usados.add(permiso)
    return Response.json({ access_token: permiso, expires_in: 3600, scope: "https://www.googleapis.com/auth/gmail.readonly" })
  }
  assert.equal(url.hostname, "gmail.googleapis.com", "ninguna otra salida a internet")
  assert.equal(init?.method ?? "GET", "GET", "solo lectura")
  const correos = buzones[new Headers(init?.headers).get("authorization")!.slice(7)]
  const id = url.pathname.split("/messages/")[1]
  if (id) return Response.json(correos.find((c) => c.id === id))
  assert.match(url.searchParams.get("q") ?? "", /from:noreply@somosmach\.com/)
  return Response.json({ messages: correos.map((c) => ({ id: c.id })) })
}

const { auth } = await import("../arch/v1/infrastructure/auth/auth.ts")
const { withPluginAuthRequest } = await import("../arch/v1/infrastructure/auth/plugin-request.ts")
const { pluginConnectionStore } = await import("../arch/v1/infrastructure/auth/plugin-auth.ts")
const { handlePluginMcp } = await import("../arch/v1/infrastructure/plugin/mcp-handler.ts")
const { encryptSecret, EMAIL_PURPOSE } = await import("../arch/v1/infrastructure/crypto/secret-crypto.ts")
const { prisma } = await import("../arch/v1/infrastructure/database/prisma/client.ts")

const post = (path: string, body?: object, cookie = "") => withPluginAuthRequest(() => auth.handler(new Request(`${origin}/api/auth${path}`, {
  method: body ? "POST" : "GET", headers: { origin, cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
})))
const FINANZAS = "openid offline_access finance:read"
const resource = `${origin}/api/mcp`
const redirect_uri = "https://client.example.com/callback"

// Conecta un asistente como lo hace un cliente MCP. `acepta` es lo que la persona dejó marcado.
// Con `registrado` reutiliza un asistente que ya estaba conectado.
async function conectar(pide: string, acepta?: string, registrado?: string) {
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
  const email = "demo@lucaplan.cl"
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
async function consultar(token: string, args: object = {}) {
  const response = await handlePluginMcp(new Request(resource, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "lucaplan_consultar_avisos_banco", arguments: { from: civil(dia(20)), to: civil(dia(1)), ...args },
    } }),
  }))
  return { status: response.status, result: response.status === 200 ? (await response.json()).result : null }
}
async function conMach(userId: string, permiso: string) {
  const bank = await prisma.bank.create({ data: { userId, name: "MACHBANK", provider: "machbank", connectionMethod: "email" } })
  const account = await prisma.financialAccount.create({ data: {
    userId, bankId: bank.id, name: "Cuenta MACH", accountType: "checking", currency: "CLP", provider: "machbank", externalId: "email:machbank:acct:4321", cardLast4: "4321", balance: 1000,
  } })
  const { enc, iv } = encryptSecret(permiso, EMAIL_PURPOSE)
  const mailbox = await prisma.emailMailbox.create({ data: { userId, emailProvider: "gmail", emailAddress: `${permiso}@example.test`, refreshTokenEnc: enc, refreshTokenIv: iv } })
  await prisma.emailBankLink.create({ data: { userId, mailboxId: mailbox.id, bankProvider: "machbank", bankId: bank.id, status: "active" } })
  return { bank, account, mailbox }
}

const demo = await prisma.user.findUniqueOrThrow({ where: { email: "demo@lucaplan.cl" } })
const otra = await prisma.user.create({ data: { id: `otra-${randomBytes(4).toString("hex")}`, name: "Otra", email: "otra@example.test" } })
const creados = [await conMach(demo.id, "permiso-demo"), await conMach(otra.id, "permiso-otra")]
const [mia, ajena] = creados
const clientes: string[] = []
try {
  const estado = async () => JSON.stringify([
    await prisma.transaction.count(), await prisma.incomeSource.count(),
    await prisma.financialAccount.findMany({ orderBy: { id: "asc" }, select: { id: true, balance: true } }),
    await prisma.emailMailbox.findMany({ orderBy: { id: "asc" }, select: { id: true, deltaLink: true, lastSyncedAt: true, discardedCount: true } }),
  ])
  const antes = await estado()

  // --- Lo ya registrado puede pedir el permiso nuevo, sin recibirlo ---
  const previa = await conectar(FINANZAS)
  clientes.push(previa.client_id)
  const VIEJOS = ["openid", "email", "offline_access", "finance:read", "finance:write"]
  await prisma.oAuthResource.update({ where: { identifier: resource }, data: { allowedScopes: VIEJOS } })
  await prisma.oAuthClient.update({ where: { clientId: previa.client_id }, data: { scopes: VIEJOS } })
  const sql = readFileSync(new URL("../prisma/migrations/20261226060000_bank_notices_scope/migration.sql", import.meta.url), "utf8")
  for (let vez = 0; vez < 2; vez++)
    for (const sentencia of sql.replace(/^--.*$/gm, "").split(";").filter((s) => s.trim())) await prisma.$executeRawUnsafe(sentencia)
  const { scopes } = await prisma.oAuthClient.findUniqueOrThrow({ where: { clientId: previa.client_id } })
  assert.deepEqual(scopes, [...VIEJOS, "bank_notices:read"])

  // --- El permiso se acepta aparte ---
  const sinMarcar = await conectar(`${FINANZAS} bank_notices:read`, FINANZAS)
  clientes.push(sinMarcar.client_id)
  let pedido = ""
  for (const { token } of [sinMarcar, previa]) {
    const { result } = await consultar(token)
    assert.equal(result.isError, true)
    assert.match(result._meta["mcp/www_authenticate"][0], /insufficient_scope/)
    pedido = /scope="([^"]*)"/.exec(result._meta["mcp/www_authenticate"][0])![1]
    assert.deepEqual(pedido.split(" ").sort(), ["bank_notices:read", ...FINANZAS.split(" ")].sort())
  }
  assert.equal(usados.size, 0, "sin permiso no se abre ningún correo")

  // --- Con permiso: lo propio, y nada más ---
  // La conexión anterior pide exactamente lo que le indicó el rechazo.
  const { token, client_id } = await conectar(pedido, undefined, previa.client_id)
  const { result } = await consultar(token, { type: "ingreso" })
  assert.ok(!result.isError, result.content?.[0]?.text)
  const { items, total, withheld } = result.structuredContent.result
  assert.deepEqual([total, withheld], [2, { unassigned: 0, unrecognized: 0 }])
  assert.deepEqual(items.map((i: { amount: { amount: number } }) => i.amount.amount).sort((a: number, b: number) => a - b), [30000, 120000])
  assert.ok(items.every((i: { status: string; evidence: string; account: { id: string } }) =>
    i.status === "no_registrado" && i.evidence === "aviso_correo" && i.account.id === mia.account.id))
  assert.doesNotMatch(JSON.stringify(result), /Ajeno|999000|11\.111\.111|example\.test|<|permiso/)
  assert.deepEqual([...usados], ["permiso-demo"], "solo se usó el permiso de correo de la persona del token")

  const pagina = (await consultar(token, { limit: 1, offset: 1 })).result.structuredContent.result
  assert.deepEqual([pagina.items.length, pagina.total, pagina.hasMore], [1, 2, false])

  // --- Entradas que intentan salir de la cuenta ---
  for (const extra of [{ accountId: ajena.account.id }, { email: "otra@example.test" }, { userId: otra.id }, { mailboxId: ajena.mailbox.id }, { from: civil(dia(120)) }])
    assert.equal((await consultar(token, extra)).result.isError, true, Object.keys(extra)[0])
  assert.deepEqual([...usados], ["permiso-demo"])
  assert.equal(await estado(), antes, "no crea movimientos ni ingresos, ni toca saldos o cursores")

  // --- Constancia sin datos, tope y revocación ---
  const constancias = await prisma.pluginOperation.findMany({ where: { userId: demo.id, clientId: client_id } })
  assert.ok(constancias.some((c) => JSON.stringify(c.result) === '{"returned":2}'))
  assert.doesNotMatch(JSON.stringify(constancias), /Clienta|120000|30000|4321/)
  await prisma.pluginOperation.createMany({ data: Array.from({ length: 20 }, (_, i) => ({
    userId: demo.id, clientId: client_id, operationId: `relleno-${i}`, toolName: "lucaplan_consultar_avisos_banco", inputHash: "-", status: "completed",
  })) })
  assert.match((await consultar(token)).result.content[0].text, /Demasiadas consultas/)
  await prisma.pluginOperation.deleteMany({ where: { userId: demo.id, clientId: client_id } })

  await prisma.emailBankLink.updateMany({ where: { mailboxId: mia.mailbox.id }, data: { status: "pending_setup" } })
  assert.equal((await consultar(token)).result.structuredContent.result.total, 0, "desconectada no se lee")

  const conexion = (await pluginConnectionStore.list(demo.id)).find((c) => c.clientId === client_id)!
  assert.ok(conexion.scopes.includes("bank_notices:read"))
  assert.equal(await pluginConnectionStore.revoke(demo.id, conexion.id), true)
  assert.equal((await consultar(token)).status, 401, "revocar corta el acceso al tiro")
  console.log("Avisos del banco por MCP: permiso aparte, aislamiento, solo lectura, tope y revocación OK")
} finally {
  await prisma.pluginOperation.deleteMany({ where: { clientId: { in: clientes } } })
  await prisma.oAuthClient.deleteMany({ where: { clientId: { in: clientes } } })
  await prisma.pluginGrantRevocation.deleteMany({ where: { clientId: { in: clientes } } })
  for (const { bank, mailbox } of creados) {
    await prisma.emailMailbox.delete({ where: { id: mailbox.id } })
    await prisma.bank.delete({ where: { id: bank.id } })
  }
  await prisma.user.delete({ where: { id: otra.id } })
  await prisma.$disconnect()
}
