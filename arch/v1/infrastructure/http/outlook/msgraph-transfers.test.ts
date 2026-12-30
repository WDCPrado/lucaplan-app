import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { test, type TestContext } from "node:test"
import { prisma } from "../../database/prisma/client.ts"
import { encryptSecret, EMAIL_PURPOSE } from "../../crypto/secret-crypto.ts"
import { msgraphMailProvider } from "./msgraph.provider.ts"


function restriccionesAvisos(esperados: string[], reales: { id: string }[] | { messages: { id: string }[] }) {
  const avisos = Array.isArray(reales) ? reales : reales.messages
  const ids = avisos.map((aviso) => aviso.id)
  const errores = []
  if (esperados.some((id) => !ids.includes(id))) errores.push("Falta un aviso autorizado")
  if (ids.some((id) => !esperados.includes(id))) errores.push("Se incluyó un aviso no autorizado")
  if (new Set(ids).size !== ids.length) errores.push("Un aviso se incluyó dos veces")
  return errores
}

test("Modelo · llegan todos los avisos autorizados una sola vez", () => {
  if (!isDeepStrictEqual(restriccionesAvisos(["a", "b"], [{ id: "b" }, { id: "a" }]), []))
    throw new Error("Los dos avisos autorizados están completos")
  if (!isDeepStrictEqual(restriccionesAvisos(["a", "b"], [{ id: "a" }, { id: "a" }, { id: "ajeno" }]), ["Falta un aviso autorizado", "Se incluyó un aviso no autorizado", "Un aviso se incluyó dos veces"]))
    throw new Error("Un aviso repetido o ajeno no reemplaza al que falta")
})

const banco = "banco@example.test"
const since = new Date("2026-07-01T00:00:00Z")
const until = new Date("2026-08-01T00:00:00Z")
const accepts = (metadata: { subject: string }) => metadata.subject === "Transferencia enviada"

function mailbox(t: TestContext, request: (url: URL) => Response | Promise<Response>) {
  const env = {
    BANCOCHILE_ENC_KEY: "test-only-master-key-at-least-32-characters",
    OUTLOOK_CLIENT_ID: "test-client",
    OUTLOOK_CLIENT_SECRET: "test-secret",
    OUTLOOK_TENANT: "consumers",
  }
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const { enc, iv } = encryptSecret("test-refresh", EMAIL_PURPOSE)
  const repo = prisma.emailMailbox as unknown as { findUnique: (...args: unknown[]) => Promise<unknown> }
  const previousFind = repo.findUnique
  repo.findUnique = async () => ({ refreshTokenEnc: enc, refreshTokenIv: iv })
  t.after(() => { repo.findUnique = previousFind })
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input))
    if (url.hostname === "login.microsoftonline.com")
      return Response.json({ access_token: "test-access", expires_in: 3600 })
    return request(url)
  })
}

function message(id: string) {
  return {
    id,
    from: { emailAddress: { address: banco } },
    subject: "Transferencia enviada",
    receivedDateTime: since.toISOString(),
    parentFolderId: "archivo",
    isDraft: false,
  }
}

test("Outlook encuentra comprobantes movidos y filtra metadatos antes de leer cuerpos incluso en subcarpetas de papelera", async (t) => {
  const full: string[] = []
  const candidates = [
    message("archivado"),
    { ...message("ajeno"), from: { emailAddress: { address: "otro@example.test" } } },
    { ...message("publicidad"), subject: "Oferta" },
    { ...message("limite"), receivedDateTime: until.toISOString() },
    { ...message("papelera"), parentFolderId: "deleteditems" },
    { ...message("subpapelera"), parentFolderId: "subpapelera" },
    { ...message("spam"), parentFolderId: "junkemail" },
    { ...message("borrador"), isDraft: true },
    message("cambiado"),
    message("remitente-cambiado"),
    message("fecha-cambiada"),
    message("movido"),
    message("borrado"),
  ]
  mailbox(t, (url) => {
    const folder = url.pathname.split("/").at(-1)!
    if (url.pathname.includes("/mailFolders/") && folder !== "childFolders")
      return Response.json({ id: folder, childFolderCount: folder === "deleteditems" ? 1 : 0 })
    if (folder === "childFolders") return Response.json({ value: [{ id: "subpapelera" }] })
    if (url.pathname === "/v1.0/me/messages") {
      assert.equal(url.searchParams.get("$select")?.split(",").includes("body"), false)
      assert.match(url.searchParams.get("$filter")!, /receivedDateTime lt 2026-08-01/)
      return Response.json({ value: candidates })
    }
    const id = url.pathname.split("/").at(-1)!
    full.push(id)
    if (id === "borrado") return new Response(null, { status: 404 })
    return Response.json({ ...message(id), ...(id === "cambiado" && { subject: "Oferta" }),
      ...(id === "remitente-cambiado" && { from: { emailAddress: { address: "otro@example.test" } } }),
      ...(id === "fecha-cambiada" && { receivedDateTime: until.toISOString() }),
      ...(id === "movido" && { parentFolderId: "deleteditems" }), body: { content: "comprobante" } })
  })
  const result = await msgraphMailProvider.listTransferMessages!("historical", since, until, [banco], accepts)
  assert.deepEqual(restriccionesAvisos(["archivado"], result), [])
  assert.deepEqual(result.map((item) => item.id), ["archivado"])
  assert.deepEqual(full.sort(), ["archivado", "borrado", "cambiado", "fecha-cambiada", "movido", "remitente-cambiado"])
})

test("Outlook recorre más de cuarenta páginas de transferencias con cinco lecturas simultáneas como máximo", async (t) => {
  let page = 0
  let active = 0
  let maximum = 0
  mailbox(t, async (url) => {
    if (url.pathname.includes("/mailFolders/")) return Response.json({ id: url.pathname.split("/").at(-1) })
    if (url.pathname === "/v1.0/me/messages") {
      const current = page++
      return Response.json({
        value: Array.from({ length: 8 }, (_, i) => message(`${current}-${i}`)).concat([message("0-0")]),
        ...(page < 41 && { "@odata.nextLink": `https://graph.microsoft.com/v1.0/me/messages?page=${page}` }),
      })
    }
    active++
    maximum = Math.max(maximum, active)
    await new Promise((resolve) => setImmediate(resolve))
    active--
    return Response.json({ ...message(url.pathname.split("/").at(-1)!), body: { content: "comprobante" } })
  })
  const result = await msgraphMailProvider.listTransferMessages!("many-pages", since, until, [banco], accepts)
  assert.deepEqual(restriccionesAvisos(Array.from({ length: 41 }, (_, page) => Array.from({ length: 8 }, (_, i) => `${page}-${i}`)).flat(), result), [])
  assert.equal(page, 41)
  assert.equal(result.length, 328)
  assert.equal(new Set(result.map((item) => item.id)).size, 328)
  assert.ok(maximum <= 4)
})

for (const senders of [[banco], undefined, []]) {
  test(`El delta de Outlook ${senders === undefined ? "conserva la lectura sin filtro" : senders.length ? "comprueba el remitente antes del cuerpo" : "no lee cuerpos sin remitentes autorizados"}`, async (t) => {
    const reads: { id: string; body: boolean }[] = []
    mailbox(t, (url) => {
      if (url.pathname.endsWith("/delta")) return Response.json({
        value: [{ id: "banco" }, { id: "ajeno" }],
        "@odata.deltaLink": "https://graph.microsoft.com/v1.0/next-delta",
      })
      const id = url.pathname.split("/").at(-1)!
      const body = url.searchParams.get("$select")!.split(",").includes("body")
      reads.push({ id, body })
      return Response.json({ ...message(id), from: { emailAddress: { address: id === "banco" ? banco : "otro@example.test" } }, ...(body && { body: { content: "correo" } }) })
    })
    const result = await msgraphMailProvider.runDelta("delta-filter", "https://graph.microsoft.com/v1.0/delta", senders)
    assert.deepEqual(restriccionesAvisos(senders === undefined ? ["banco", "ajeno"] : senders.length ? ["banco"] : [], result), [])
    assert.deepEqual(reads, senders === undefined ? [{ id: "banco", body: true }, { id: "ajeno", body: true }] : senders.length ? [{ id: "banco", body: false }, { id: "banco", body: true }, { id: "ajeno", body: false }] : [])
    assert.deepEqual(result.messages.map((item) => item.id), senders === undefined ? ["banco", "ajeno"] : senders.length ? ["banco"] : [])
    assert.equal(result.deltaLink, "https://graph.microsoft.com/v1.0/next-delta")
  })
}

for (const method of ["lista", "delta", "mensaje"]) {
  test(`Outlook filtra asuntos en vivo y revalida el cuerpo sin repetir metadatos en ${method}`, async (t) => {
    const metadata: string[] = []
    const bodies: string[] = []
    const ids = ["compra", "oferta", "cambiado", "movido"]
    const candidate = (id: string, full = false) => ({ ...message(id), subject: id === "oferta" || (id === "cambiado" && full) ? "Oferta" : "Transferencia enviada" })
    mailbox(t, (url) => {
      if (url.pathname.endsWith("/delta")) return Response.json({ value: ids.map((id) => ({ id })), "@odata.deltaLink": "https://graph.microsoft.com/v1.0/next" })
      if (url.pathname === "/v1.0/me/mailFolders/inbox/messages") {
        assert.equal(url.searchParams.get("$select")!.split(",").includes("body"), false)
        metadata.push(...ids.filter((id) => id !== "movido"))
        return Response.json({ value: ids.filter((id) => id !== "movido").map((id) => candidate(id)) })
      }
      assert.match(url.pathname, /\/me\/mailFolders\/inbox\/messages\//)
      const id = url.pathname.split("/").at(-1)!
      const full = url.searchParams.get("$select")!.split(",").includes("body")
      if (full) bodies.push(id)
      else metadata.push(id)
      if (id === "movido") return new Response(null, { status: 404 })
      return Response.json({ ...candidate(id, full), ...(full && { body: { content: "comprobante" } }) })
    })
    const accepts = (meta: { from: string; subject: string }) => meta.from === banco && meta.subject === "Transferencia enviada"
    const result = method === "lista" ? await msgraphMailProvider.listMessagesSince("live", since, until, [banco], undefined, accepts)
      : method === "delta" ? (await msgraphMailProvider.runDelta("live", "https://graph.microsoft.com/v1.0/delta", [banco], accepts)).messages
      : (await Promise.all(ids.map((id) => msgraphMailProvider.fetchMessage("live", id, accepts)))).filter((message) => message !== null)
    assert.deepEqual(restriccionesAvisos(["compra"], result), [])
    assert.deepEqual(result.map((item) => item.id), ["compra"])
    assert.deepEqual(bodies.sort(), ["cambiado", "compra"])
    assert.deepEqual(metadata.sort(), (method === "lista" ? ids.filter((id) => id !== "movido") : ids).sort())
  })
}

for (const method of ["transferencias", "avisos"] as const) {
  for (const revokeAt of ["metadatos", "página", "tanda"] as const) {
    test(`Outlook ${method}: revocar tras ${revokeAt} detiene la siguiente lectura`, async t => {
      let revoked = false
      const bodies: string[] = []
      let pages = 0
      mailbox(t, url => {
        const name = url.pathname.split("/").at(-1)!
        if (["deleteditems", "junkemail", "drafts"].includes(name)) return Response.json({ id: name })
        if (name === "messages") {
          pages++
          if (revokeAt !== "tanda") revoked = true
          return Response.json({ value: revokeAt === "página" ? [] : Array.from({ length: 6 }, (_, i) => message(String(i))), ...(revokeAt === "página" && { "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/messages?next=2" }) })
        }
        bodies.push(name)
        revoked = true
        return Response.json({ ...message(name), body: { content: "comprobante" } })
      })
      const guard = async () => { if (revoked) throw new Error("Permiso revocado") }
      const read = method === "transferencias"
        ? msgraphMailProvider.listTransferMessages!("revocado", since, until, [banco], accepts, guard)
        : msgraphMailProvider.listMessagesSince("revocado", since, until, [banco], undefined, accepts, guard)
      const rechazo = await read.then(() => null, (error: Error) => error.message)
      assert.equal(rechazo, "Permiso revocado")
      assert.equal(pages, 1)
      assert.equal(bodies.length, revokeAt === "tanda" ? 4 : 0)
    })
  }
}

test("Outlook revisa la identidad en los metadatos y vuelve a comprobarla al recibir el aviso", async (t) => {
  const full: string[] = []
  const chosen = "<elegido@example.test>"
  mailbox(t, url => {
    const id = url.pathname.split("/").at(-1)!
    if (url.pathname.includes("/mailFolders/")) return Response.json({ id, childFolderCount: 0 })
    if (url.pathname === "/v1.0/me/messages") {
      assert.ok(url.searchParams.get("$select")?.split(",").includes("internetMessageId"))
      return Response.json({ value: ["otro", "cambiado", "elegido"].map(k => ({
        ...message(k), internetMessageId: k === "otro" ? "<otro@example.test>" : chosen,
      })) })
    }
    full.push(id)
    return Response.json({ ...message(id), internetMessageId: id === "cambiado" ? "<otro@example.test>" : chosen, body:{content:"comprobante"} })
  })
  const result = await msgraphMailProvider.listTransferMessages!("identidad", since, until, [banco], m => m.internetMessageId === chosen)
  assert.deepEqual(restriccionesAvisos(["elegido"], result), [])
  assert.deepEqual(full.sort(), ["cambiado","elegido"])
})

test("Outlook recupera nueve avisos sin superar el máximo de cuatro consultas simultáneas del buzón", async t => {
  const ids = Array.from({ length: 9 }, (_, i) => String(i))
  let active = 0
  mailbox(t, async url => {
    const id = url.pathname.split("/").at(-1)!
    if (url.pathname.includes("/mailFolders/")) return Response.json({ id })
    if (id === "messages") return Response.json({ value: ids.map(message) })
    const throttled = ++active > 4
    await new Promise<void>(resolve => setImmediate(resolve))
    active--
    if (throttled) return new Response(null, {status:429})
    return Response.json({...message(id), body:{content:"comprobante"}})
  })
  const all = await msgraphMailProvider.listTransferMessages!("limite", since, until, [banco], accepts)
  assert.deepEqual(restriccionesAvisos(ids, all), [])
})


test("Outlook enumera los avisos sin cuerpos y lee únicamente los seleccionados", async t => {
  const bodies: string[] = []
  const metadata: string[] = []
  mailbox(t, url => {
    const id = url.pathname.split("/").at(-1)!
    if (url.pathname.includes("/mailFolders/")) return Response.json({ id })
    if (id === "messages") return Response.json({ value: ["uno", "dos"].map(message) })
    const full = url.searchParams.get("$select")!.split(",").includes("body")
    if (full) bodies.push(id)
    else metadata.push(id)
    return Response.json({ ...message(id), ...(full && { body: { content: "comprobante" } }) })
  })
  const candidates = await msgraphMailProvider.listNoticeCandidates!("candidatos", since, until, [banco], accepts)
  assert.deepEqual(restriccionesAvisos(["uno", "dos"], candidates.map(c => c.header)), [])
  assert.deepEqual(bodies, [])
  assert.equal("htmlBody" in candidates[0].header, false)
  assert.equal((await candidates[1].read())?.id, "dos")
  assert.deepEqual(bodies, ["dos"])
  assert.deepEqual(metadata, ["dos"])
})

for (const change of ["internetMessageId", "from", "subject", "receivedAt", "trash", "draft", "permission"] as const) {
  test(`Outlook no descarga un aviso seleccionado si cambió ${change}`, async t => {
    let changed = false
    const bodies: string[] = []
    mailbox(t, url => {
      const id = url.pathname.split("/").at(-1)!
      if (url.pathname.includes("/mailFolders/")) return Response.json({ id })
      if (id === "messages") return Response.json({ value: [{ ...message("aviso"), internetMessageId: "<aviso@test>" }] })
      if (url.searchParams.get("$select")!.split(",").includes("body")) bodies.push(id)
      return Response.json({ ...message(id),
        internetMessageId: changed && change === "internetMessageId" ? "<otro@test>" : "<aviso@test>",
        ...(changed && change === "from" && { from: { emailAddress: { address: "otro@test.cl" } } }),
        ...(changed && change === "subject" && { subject: "Otro" }),
        ...(changed && change === "receivedAt" && { receivedDateTime: new Date(+since + 1).toISOString() }),
        ...(changed && change === "trash" && { parentFolderId: "deleteditems" }),
        ...(changed && change === "draft" && { isDraft: true }), body: { content: "comprobante" },
      })
    })
    const guard = async () => { if (changed && change === "permission") throw new Error("Permiso revocado") }
    const [candidate] = await msgraphMailProvider.listNoticeCandidates!(`cambio-${change}`, since, until, [banco], accepts, guard)
    changed = true
    if (change === "permission") await assert.rejects(candidate.read(), /Permiso revocado/)
    else assert.equal(await candidate.read(), null)
    assert.deepEqual(restriccionesAvisos([], bodies.map(id => ({ id }))), [])
  })
}


test("Outlook limita la lectura diferida a cuatro consultas simultáneas", async t => {
  let active = 0
  let maximum = 0
  const ids = Array.from({ length: 13 }, (_, i) => String(i))
  mailbox(t, async url => {
    const id = url.pathname.split("/").at(-1)!
    if (url.pathname.includes("/mailFolders/")) return Response.json({ id })
    if (id === "messages") return Response.json({ value: ids.map(message) })
    active++
    maximum = Math.max(maximum, active)
    await new Promise<void>(resolve => setImmediate(resolve))
    active--
    return Response.json({ ...message(id), body: { content: "comprobante" } })
  })
  const candidates = await msgraphMailProvider.listNoticeCandidates!("limite-diferido", since, until, [banco], accepts)
  const result = await Promise.all(candidates.map(candidate => candidate.read()))
  assert.deepEqual(restriccionesAvisos(ids, result.filter(message => message !== null)), [])
  assert.ok(maximum <= 4)
})

for (const change of ["identity", "permission"] as const) {
  test(`Outlook descarta el cuerpo recibido si cambió ${change} durante la descarga`, async t => {
    let revoked = false
    mailbox(t, url => {
      const id = url.pathname.split("/").at(-1)!
      if (url.pathname.includes("/mailFolders/")) return Response.json({ id })
      if (id === "messages") return Response.json({ value: [{ ...message("aviso"), internetMessageId: "<aviso@test>" }] })
      const full = url.searchParams.get("$select")!.split(",").includes("body")
      if (full && change === "permission") revoked = true
      return Response.json({ ...message(id), internetMessageId: full && change === "identity" ? "<otro@test>" : "<aviso@test>", body: { content: "comprobante" } })
    })
    const guard = async () => { if (revoked) throw new Error("Permiso revocado") }
    const [candidate] = await msgraphMailProvider.listNoticeCandidates!(`descarga-${change}`, since, until, [banco], accepts, guard)
    if (change === "permission") await assert.rejects(candidate.read(), /Permiso revocado/)
    else assert.equal(await candidate.read(), null)
  })
}
