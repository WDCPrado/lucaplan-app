import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { readingDismiss } from "../lib/mailbox-reading-schemas.ts"

const db = new URL(process.env.DATABASE_URL ?? "http://missing")
assert.ok(["localhost", "127.0.0.1"].includes(db.hostname) && db.pathname === "/card_correction_test", "usa la base local aislada")
assert.equal(process.env.RAILWAY_ENVIRONMENT_NAME, "lucaplan-pr-1")
const origin = "https://demo.example.com"
Object.assign(process.env, {
  BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "solo-pruebas-locales-".repeat(3), RAILWAY_PUBLIC_DOMAIN: "demo.example.com",
  BANCOCHILE_ENC_KEY: "solo-pruebas-locales-".repeat(3), GMAIL_CLIENT_ID: "cliente-ficticio", GMAIL_CLIENT_SECRET: "ficticio",
})

const dia = (n: number) => new Date(Date.now() - n * 86_400_000)
const civil = (d: Date) => d.toISOString().slice(0, 10)
const cuentaMach = "99488776549"
const abono = (id: string, de: string, monto: string, destino = "") => ({
  id, labelIds: ["INBOX"], internalDate: String(+dia(2)),
  payload: {
    mimeType: "text/html",
    headers: [
      { name: "From", value: "MACH <noreply@somosmach.com>" }, { name: "Subject", value: `Recibiste una transferencia de ${de}` },
      { name: "Message-ID", value: `<${id}@example.test>` },
    ],
    body: { data: Buffer.from(`<p>Acabas de recibir una transferencia de ${de}.</p><table><tr><td>RUT</td><td>11.111.111-1</td></tr>${destino && `<tr><td>Cuenta destino</td><td>${destino}</td></tr>`}<tr><td>Monto</td><td>${monto}</td></tr></table>`).toString("base64url") },
  },
})
const buzones: Record<string, ReturnType<typeof abono>[]> = {
  "permiso-demo": [abono("d1", "Clienta Demo", "$120.000"), abono("d2", "Clienta Demo", "$30.000"),
    { ...abono("d3", "Falsa", "$1"), payload: { ...abono("d3", "Falsa", "$1").payload, headers: [{ name: "From", value: '"noreply@somosmach.com" <estafa@example.test>' }] } }],
  "permiso-otra": [abono("o1", "Pagador Ajeno", "$999.000")],
}
const usados = new Set<string>()
const cuerpos: string[] = []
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
  if (id && url.searchParams.get("format") === "full") cuerpos.push(id)
  if (id) return Response.json(correos.find((c) => c.id === id))
  assert.match(url.searchParams.get("q") ?? "", /from:noreply@somosmach\.com/)
  return Response.json({ messages: correos.map((c) => ({ id: c.id })) })
}

const { pluginConnectionStore } = await import("../arch/v1/infrastructure/auth/plugin-auth.ts")
const { handlePluginMcp } = await import("../arch/v1/infrastructure/plugin/mcp-handler.ts")
const { encryptSecret, EMAIL_PURPOSE } = await import("../arch/v1/infrastructure/crypto/secret-crypto.ts")
const { prisma } = await import("../arch/v1/infrastructure/database/prisma/client.ts")
const { makeMailboxReadingStore } = await import("../arch/v1/infrastructure/database/prisma/mailbox-readings.infrastructure.ts")
const { numberHash } = await import("../arch/v1/infrastructure/database/prisma/transfer-identifiers.ts")

const FINANZAS = "openid offline_access finance:read"
const resource = `${origin}/api/mcp`
const { conectarAsistente } = await import("./mcp-oauth.ts")
const conectar = (pide: string, acepta?: string, registrado?: string) =>
  conectarAsistente(origin, "demo@lucaplan.cl", pide, acepta, registrado)

const rango = { from: civil(dia(20)), to: civil(dia(1)) }
const consultar = (token: string, args: object = {}) =>
  llamar(token, "lucaplan_consultar_avisos_banco", { ...rango, ...args })

async function llamar(token: string, name: string, args: object = {}) {
  const response = await handlePluginMcp(new Request(resource, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name, arguments: args,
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
  const store = makeMailboxReadingStore()
  const testKey = "a".repeat(64)
  const mailbox = mia.mailbox.id
  const evidence = { messageKey: testKey, senderBank: "MACHBANK", receivedAt: dia(2) }
  await store.save(demo.id, mailbox, [{ ...evidence, reason: "incomplete" }])
  const pending = await store.pending(demo.id, mailbox)
  assert.equal(pending.pendingCount, 1)
  assert.equal(readingDismiss.safeParse({ mailboxId: mailbox, dismissId: pending.pending[0].id }).success, false)
  await assert.rejects(store.dismiss(otra.id, mailbox, pending.pending[0].id, 0))
  await assert.rejects(store.dismiss(demo.id, mailbox, pending.pending[0].id, 2))
  await store.dismiss(demo.id, mailbox, pending.pending[0].id, 0)
  const known = async (history: boolean) => (await store.known(demo.id, mailbox, [testKey], history)).has(testKey)
  assert.equal(await known(false), true, "un pendiente oculto no vuelve en la sincronización normal")
  assert.equal(await known(true), false, "la recuperación expresa vuelve a intentar el aviso incompleto")
  await store.save(demo.id, mailbox, [{ ...evidence, reason: "unmatched" }])
  assert.equal((await store.pending(demo.id, mailbox)).pendingCount, 0, "el aviso sigue oculto al cambiar su motivo")
  await store.save(demo.id, mailbox, [{ ...evidence, reason: "processed" }])
  assert.equal(await known(true), true, "el aviso ya resuelto no se vuelve a leer")
  const antes = await estado()

  const manual = { ...evidence, messageKey: "b".repeat(64) }
  await store.save(demo.id, mailbox, [{ ...manual, reason: "incomplete", issues: ["bank"] }])
  const [aviso] = (await store.pending(demo.id, mailbox)).pending
  assert.ok(store.getPending && store.correct)
  assert.equal(await store.getPending(otra.id, mailbox, aviso.id), null)
  const correction = {
    correctedAccountId: mia.account.id, targetBank: "MACHBANK", last4: "4321",
    amount: "21900", currency: "CLP", date: dia(2),
  }
  await assert.rejects(store.correct(otra.id, mailbox, aviso.id, 0, correction))
  await store.correct(demo.id, mailbox, aviso.id, 0, correction)
  await assert.rejects(store.correct(demo.id, mailbox, aviso.id, 0, { ...correction, amount: "1" }))
  assert.ok((await store.known(demo.id, mailbox, [manual.messageKey], true)).has(manual.messageKey))
  await store.save(demo.id, mailbox, [{ ...manual, amount: "1", reason: "processed" }])
  const [kept] = (await store.pending(demo.id, mailbox)).pending
  assert.equal(kept.amount, correction.amount, "sincronizar no reemplaza la corrección")
  assert.ok(kept.corrected && !("correctedAccountId" in kept) && !("messageKey" in kept))
  assert.equal(await estado(), antes, "corregir un aviso conserva movimientos, saldos y cursores")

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

  for (const cambio of ["20261230211500_notice_context_and_management", "20261230213000_notice_evidence_scope"]) {
    const migration = readFileSync(new URL(`../prisma/migrations/${cambio}/migration.sql`, import.meta.url), "utf8")
    for (let vez = 0; vez < 2; vez++)
      for (const sentencia of migration.split(";").filter((s) => s.trim().startsWith("UPDATE")))
        await prisma.$executeRawUnsafe(sentencia)
  }
  const opcionales = ["bank_notices:read", "bank_notices:manage", "bank_notices:evidence"]
  const permitidos = await prisma.oAuthClient.findUniqueOrThrow({ where: { clientId: previa.client_id } })
  assert.deepEqual(permitidos.scopes, [...VIEJOS, ...opcionales])
  const sinMarcar = await conectar(`${FINANZAS} ${opcionales.join(" ")}`, FINANZAS)
  clientes.push(sinMarcar.client_id)
  let pedido = ""
  for (const { token } of [sinMarcar, previa]) {
    const { result } = await consultar(token)
    assert.equal(result.isError, true)
    assert.match(result._meta["mcp/www_authenticate"][0], /insufficient_scope/)
    pedido = /scope="([^"]*)"/.exec(result._meta["mcp/www_authenticate"][0])![1]
    assert.deepEqual(pedido.split(" ").sort(), ["bank_notices:read", ...FINANZAS.split(" ")].sort())
  }
  const listar = "lucaplan_listar_avisos_pendientes"
  const leer = "lucaplan_leer_evidencia_avisos"
  const inspeccionar = "lucaplan_revisar_aviso"
  const corregir = "lucaplan_corregir_aviso"
  const ocultar = "lucaplan_marcar_aviso_revisado"
  const reintentar = "lucaplan_reintentar_aviso_luna"
  for (const { token } of [sinMarcar, previa]) {
    for (const tool of [listar, leer, inspeccionar, corregir, ocultar, reintentar]) {
      const denial = (await llamar(token, tool)).result
      assert.match(denial._meta["mcp/www_authenticate"][0], /insufficient_scope/)
    }
  }
  assert.equal(usados.size, 0, "sin permiso no se abre ningún correo")

  const { token, client_id } = await conectar(pedido, undefined, previa.client_id)
  const ingresos = { type: "ingreso" }
  const sinCuenta = (await consultar(token, ingresos)).result.structuredContent.result
  assert.equal(sinCuenta.total, 0, "el nombre de MACH sin destino no prueba que el abono llegó a esa cuenta")
  assert.equal(sinCuenta.withheld.unrecognized, 2)
  buzones["permiso-demo"][0] = abono("d1", "Clienta Demo", "$120.000", cuentaMach)
  buzones["permiso-demo"][1] = { ...abono("d2", "Clienta Demo", "$30.000", cuentaMach), labelIds: [] }
  const sinVinculo = (await consultar(token, ingresos)).result.structuredContent.result
  assert.equal(sinVinculo.total, 0, "los dígitos de la tarjeta no bastan para identificar el destino")
  assert.equal(sinVinculo.withheld.unassigned, 2)
  await prisma.ownTransferTarget.create({ data: {
    userId: demo.id, bankKey: "machbank", accountId: mia.account.id,
    numberHash: numberHash(demo.id, cuentaMach), last4: cuentaMach.slice(-4),
  } })
  const { result } = await consultar(token, ingresos)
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

  for (const extra of [{ accountId: ajena.account.id }, { email: "otra@example.test" }, { userId: otra.id }, { mailboxId: ajena.mailbox.id }, { from: civil(dia(120)) }])
    assert.equal((await consultar(token, extra)).result.isError, true, Object.keys(extra)[0])
  assert.deepEqual([...usados], ["permiso-demo"])
  assert.equal(await estado(), antes, "no crea movimientos ni ingresos, ni toca saldos o cursores")

  const constancias = await prisma.pluginOperation.findMany({ where: { userId: demo.id, clientId: client_id } })
  assert.ok(constancias.some((c) => JSON.stringify(c.result) === '{"returned":2}'))
  assert.doesNotMatch(JSON.stringify(constancias), /Clienta|120000|30000|4321/)
  await prisma.pluginOperation.createMany({ data: Array.from({ length: 20 }, (_, i) => ({
    userId: demo.id, clientId: client_id, operationId: `relleno-${i}`, toolName: "lucaplan_consultar_avisos_banco", inputHash: "-", status: "completed",
  })) })
  assert.match((await consultar(token)).result.content[0].text, /Demasiadas consultas/)
  await prisma.pluginOperation.deleteMany({ where: { userId: demo.id, clientId: client_id } })

  for (const tool of [leer, listar])
    assert.match((await llamar(token, tool)).result._meta["mcp/www_authenticate"][0], /insufficient_scope/)

  const interpreter = await conectar("bank_notices:evidence")
  clientes.push(interpreter.client_id)
  assert.equal((await llamar(interpreter.token, listar)).result.isError, true)
  for (const extra of [{ limit: 21 }, { limit: 0 }, { offset: -1 }, { mailboxId: mailbox }, { from: civil(dia(367)) }])
    assert.equal((await llamar(interpreter.token, leer, { ...rango, ...extra })).result.isError, true)
  const fichas = (await llamar(interpreter.token, leer, rango)).result
  assert.ok(!fichas.isError, fichas.content?.[0]?.text)
  const vista = fichas.structuredContent.result
  assert.equal(vista.total, 2)
  assert.ok(vista.items.every((i: { reading: { bank: string } }) => i.reading.bank === "machbank"))
  assert.doesNotMatch(JSON.stringify(fichas), /Clienta|120[.]?000|30[.]?000|99488776549|example\.test|permiso-demo|htmlBody|subject/)
  const registro = await prisma.pluginOperation.findFirstOrThrow({ where: { clientId: interpreter.client_id, status: "completed" } })
  assert.deepEqual(registro.result, { returned: 2 })
  cuerpos.length = 0
  const paginaDeUno = { ...rango, limit: 1 }
  const primera = (await llamar(interpreter.token, leer, paginaDeUno)).result.structuredContent.result
  assert.equal(primera.total, 2)
  assert.equal(primera.items.length, 1)
  assert.equal(cuerpos.length, 1)
  assert.match(primera.nextCursor, /^[a-f0-9]{64}$/)
  assert.equal((await llamar(interpreter.token, leer, { ...paginaDeUno, offset: 1 })).result.isError, true)
  buzones["permiso-demo"].push({ ...abono("nuevo", "Clienta Demo", "$1.000", cuentaMach), internalDate: String(+dia(1.5)) })
  const siguiente = { ...paginaDeUno, cursor: primera.nextCursor }
  const segunda = (await llamar(interpreter.token, leer, siguiente)).result.structuredContent.result
  assert.equal(segunda.items.length, 1)
  assert.equal(segunda.nextCursor, null)
  assert.deepEqual(cuerpos.sort(), ["d1", "d2"], "la llegada de otro aviso no desplaza la segunda página ni vuelve a abrir cuerpos")
  assert.equal((await llamar(interpreter.token, leer, { ...siguiente, from: civil(dia(22)) })).result.isError, true)
  assert.equal(cuerpos.length, 2, "un cursor inválido se rechaza antes de bajar cuerpos")
  buzones["permiso-demo"].pop()

  await store.save(otra.id, ajena.mailbox.id, [{ ...manual, reason: "incomplete" }])
  const [privado] = (await store.pending(otra.id, ajena.mailbox.id)).pending
  const gestor = await conectar("bank_notices:manage")
  clientes.push(gestor.client_id)
  const gestiona = (nombre: string, datos: object = {}) => llamar(gestor.token, nombre, datos).then((r) => r.result)
  assert.equal((await gestiona(leer, rango)).isError, true)
  assert.equal((await gestiona(listar, { mailboxId: mailbox })).isError, true)
  const externo = { senderBank: "Banco BICE", receivedAt: dia(5), reason: "incomplete" } as const
  await store.save(demo.id, mailbox, [
    { ...externo, messageKey: "c".repeat(64), issues: ["instrument"] },
    { ...externo, messageKey: "d".repeat(64), incomingTransfer: true },
    { ...externo, messageKey: "e".repeat(64), reason: "conflict", issues: ["banks"] },
  ])
  const migracion = readFileSync(new URL("../prisma/migrations/20261230220000_notice_transfer_origin/migration.sql", import.meta.url), "utf8")
  const completarOrigen = migracion.split(";").find((sql) => sql.trim().startsWith("UPDATE"))!
  await prisma.$executeRawUnsafe(completarOrigen)
  const antiguos = await prisma.emailNoticeRead.findMany({ where: { mailboxId: mailbox, senderBank: externo.senderBank } })
  const compra = antiguos.find((row) => !row.incomingTransfer)!
  const transferencia = antiguos.find((row) => row.messageKey === "d".repeat(64))!
  const discrepancia = antiguos.find((row) => row.messageKey === "e".repeat(64))!
  assert.ok(compra && transferencia.incomingTransfer && discrepancia.incomingTransfer)
  assert.equal(compra.messageKey, "c".repeat(64))
  const soloVinculados = await gestiona(listar)
  assert.ok(!JSON.stringify(soloVinculados).includes(transferencia.id))
  assert.ok(!JSON.stringify(soloVinculados).includes(compra.id))
  await prisma.emailMailbox.update({ where: { id: mailbox }, data: { transfersSince: dia(3) } })
  const pendientes = await gestiona(listar)
  assert.ok(!pendientes.isError, pendientes.content?.[0]?.text)
  const filas = pendientes.structuredContent.result.items
  assert.equal(pendientes.structuredContent.result.total, soloVinculados.structuredContent.result.total + 2)
  assert.ok(filas.some((fila: { noticeId: string }) => fila.noticeId === discrepancia.id))
  assert.ok(filas.some((fila: { noticeId: string }) => fila.noticeId === transferencia.id))
  assert.ok(!JSON.stringify(pendientes).includes(compra.id))
  const ficha = filas.find((fila: { noticeId: string }) => fila.noticeId === aviso.id)
  assert.ok(ficha?.corrected)
  assert.ok(!JSON.stringify(pendientes).includes(privado.id))
  assert.doesNotMatch(JSON.stringify(pendientes), /messageKey|mailboxId|permiso-otra|htmlBody|@example.test/)
  const seleccion = { noticeId: aviso.id, revision: ficha.revision, permissionVersion: ficha.permissionVersion }
  assert.equal((await gestiona(inspeccionar, { ...seleccion, noticeId: compra.id, revision: compra.revision })).isError, true)
  assert.equal((await gestiona(ocultar, { ...seleccion, noticeId: compra.id, revision: compra.revision, confirmed: true, operationId: "ocultar-externo" })).isError, true)
  assert.ok(await store.getPending(demo.id, mailbox, compra.id))
  assert.equal((await gestiona(inspeccionar, { ...seleccion, noticeId: privado.id })).isError, true)
  const revisar = await gestiona(inspeccionar, seleccion)
  assert.ok(!revisar.isError, revisar.content?.[0]?.text)
  assert.equal(revisar.structuredContent.result.correctedAccountId, mia.account.id)
  const datos = { ...seleccion, amount: 32900, currency: "CLP", date: civil(dia(3)), accountId: mia.account.id, operationId: "correccion-demo" }
  assert.equal((await gestiona(corregir, datos)).isError, true)
  const confirmado = { ...datos, confirmed: true }
  assert.equal((await gestiona(corregir, { ...confirmado, accountId: ajena.account.id })).isError, true)
  assert.equal((await gestiona(reintentar, { ...seleccion, confirmCredits: true, operationId: "sin-luna" })).isError, true)
  const correccion = await gestiona(corregir, confirmado)
  assert.ok(!correccion.isError, correccion.content?.[0]?.text)
  assert.deepEqual((await gestiona(corregir, confirmado)).structuredContent, correccion.structuredContent)
  const actualizado = await store.getPending(demo.id, mailbox, aviso.id)
  assert.equal(actualizado?.amount, "32900")
  assert.equal(actualizado?.revision, ficha.revision + 1)
  const marcar = { ...seleccion, confirmed: true, operationId: "revisado-demo" }
  assert.equal((await gestiona(ocultar, marcar)).isError, true)
  const visto = await gestiona(ocultar, { ...marcar, revision: actualizado.revision })
  assert.ok(!visto.isError, visto.content?.[0]?.text)
  assert.equal(await store.getPending(demo.id, mailbox, aviso.id), null)
  const messageKey = "f".repeat(64)
  await store.save(demo.id, mailbox, [{ ...externo, messageKey, reason: "order", amount: "1000", currency: "CLP", date: dia(5), incomingTransfer: true }])
  const claro = await prisma.emailNoticeRead.findUniqueOrThrow({ where: { mailboxId_messageKey: { mailboxId: mailbox, messageKey } } })
  const lote = {
    items: [discrepancia, privado, claro].map(({ id, revision }) => ({
      noticeId: id, revision, permissionVersion: ficha.permissionVersion, confirmed: true, operationId: `lote-${id}`,
    })),
  }
  const marcarLote = async (pedido: object) => (await gestiona("lucaplan_marcar_avisos_revisados", pedido))
  assert.equal((await marcarLote({ items: [...lote.items, lote.items[0]] })).isError, true)
  const estados = (r: { structuredContent: { result: { items: { status: string }[] } } }) => r.structuredContent.result.items.map((i) => i.status)
  const marcados = await marcarLote(lote)
  assert.deepEqual(estados(marcados), ["rejected", "rejected", "dismissed"])
  assert.deepEqual(estados(await marcarLote(lote)), ["rejected", "rejected", "dismissed"], "repetir el lote no cambia el resultado")
  assert.ok(await store.getPending(demo.id, mailbox, discrepancia.id), "el aviso ambiguo sigue pendiente")
  assert.ok(await store.getPending(otra.id, ajena.mailbox.id, privado.id), "el aviso de otra persona sigue pendiente")
  assert.equal(await store.getPending(demo.id, mailbox, claro.id), null)
  assert.equal(await prisma.pluginOperation.count({ where: { userId: demo.id, operationId: { startsWith: "lote-" } } }), 1)
  assert.deepEqual([...usados], ["permiso-demo"])
  assert.equal(await estado(), antes, "revisar por agente no mueve saldos, ingresos ni cursores")
  const acceso = (await pluginConnectionStore.list(demo.id)).find((c) => c.clientId === gestor.client_id)!
  assert.equal(await pluginConnectionStore.revoke(demo.id, acceso.id), true)
  assert.equal((await llamar(gestor.token, listar)).status, 401)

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
  await prisma.ownTransferTarget.deleteMany({ where: { userId: demo.id, accountId: mia.account.id } })
  for (const { bank, mailbox } of creados) {
    await prisma.emailMailbox.delete({ where: { id: mailbox.id } })
    await prisma.bank.delete({ where: { id: bank.id } })
  }
  await prisma.user.delete({ where: { id: otra.id } })
  await prisma.$disconnect()
}
