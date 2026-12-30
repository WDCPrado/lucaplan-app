import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import { createGmailApi } from "./gmail-api.ts"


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

test("Buscar transferencias en Gmail incluye archivados y rechaza ajenos, otros asuntos y carpetas excluidas antes del cuerpo", async () => {
  const full: string[] = []
  const metadata = new Set<string>()
  const ids = ["archivado", "ajeno", "publicidad", "limite", "papelera", "spam", "borrador", "cambiado", "remitente-cambiado", "fecha-cambiada", "movido", "borrado"]
  const api = createGmailApi(async (path) => {
    const url = new URL(path, "https://gmail.test/")
    if (url.pathname === "/messages") {
      assert.equal(url.searchParams.has("labelIds"), false)
      assert.match(url.searchParams.get("q")!, /-in:trash -in:spam -in:drafts/)
      return Response.json({ messages: ids.map((id) => ({ id })) })
    }
    const id = url.pathname.split("/").at(-1)!
    const isFull = url.searchParams.get("format") === "full"
    if (isFull) {
      assert.ok(metadata.has(id))
      full.push(id)
      if (id === "borrado") return new Response(null, { status: 404 })
    } else {
      assert.ok(url.searchParams.getAll("metadataHeaders").includes("Subject"))
      metadata.add(id)
    }
    const subject = id === "publicidad" || (id === "cambiado" && isFull) ? "Oferta" : "Transferencia enviada"
    const labels: Record<string, string[]> = { papelera: ["TRASH"], spam: ["SPAM"], borrador: ["DRAFT"] }
    return Response.json({
      id,
      labelIds: id === "movido" && isFull ? ["TRASH"] : labels[id] ?? ["ARCHIVED"],
      internalDate: String(id === "limite" || (id === "fecha-cambiada" && isFull) ? +until : +since),
      payload: {
        headers: [
          { name: "From", value: (id === "ajeno" || (id === "remitente-cambiado" && isFull)) ? `"${banco}" <otro@example.test>` : banco },
          { name: "Subject", value: subject },
        ],
        mimeType: "text/plain",
        ...(isFull && { body: { data: Buffer.from("comprobante").toString("base64url") } }),
      },
    })
  })
  const messages = await api.listTransferMessages(since, until, [banco], accepts)
  assert.deepEqual(restriccionesAvisos(["archivado"], messages), [])
  assert.deepEqual(messages.map((message) => message.id), ["archivado"])
  assert.deepEqual(full.sort(), ["archivado", "borrado", "cambiado", "fecha-cambiada", "movido", "remitente-cambiado"])
})

test("Gmail pagina más de cuarenta páginas al buscar transferencias y evita duplicar comprobantes", async () => {
  let page = 0
  let active = 0
  let maximum = 0
  const api = createGmailApi(async (path) => {
    const url = new URL(path, "https://gmail.test/")
    if (url.pathname === "/messages") {
      const current = page++
      return Response.json({
        messages: Array.from({ length: 8 }, (_, i) => ({ id: `${current}-${i}` })).concat([{ id: "0-0" }]),
        ...(page < 41 && { nextPageToken: String(page) }),
      })
    }
    active++
    maximum = Math.max(maximum, active)
    await new Promise((resolve) => setImmediate(resolve))
    active--
    return Response.json({
      id: url.pathname.split("/").at(-1),
      labelIds: [],
      internalDate: String(+since),
      payload: {
        headers: [{ name: "From", value: banco }, { name: "Subject", value: "Transferencia enviada" }],
        mimeType: "text/plain",
        body: { data: Buffer.from("comprobante").toString("base64url") },
      },
    })
  })
  const result = await api.listTransferMessages(since, until, [banco], accepts)
  assert.deepEqual(restriccionesAvisos(Array.from({ length: 41 }, (_, page) => Array.from({ length: 8 }, (_, i) => `${page}-${i}`)).flat(), result), [])
  assert.equal(page, 41)
  assert.equal(result.length, 328)
  assert.equal(new Set(result.map((message) => message.id)).size, 328)
  assert.ok(maximum <= 5)
})

test("Gmail no consulta el buzón al buscar transferencias sin remitentes autorizados", async () => {
  const api = createGmailApi(async () => { throw new Error("No debe consultar") })
  const result = await api.listTransferMessages(since, until, [], accepts)
  assert.deepEqual(restriccionesAvisos([], result), [])
  assert.deepEqual(result, [])
})

for (const method of ["transferencias", "avisos"] as const) {
  for (const revokeAt of ["listado", "metadatos", "cuerpo", "página"] as const) {
    test(`Gmail ${method}: revocar tras ${revokeAt} detiene la siguiente tanda`, async () => {
      let revoked = false
      const calls: string[] = []
      const api = createGmailApi(async path => {
        calls.push(path)
        const url = new URL(path, "https://gmail.test")
        if (url.pathname === "/messages") {
          if (revokeAt === "listado" || revokeAt === "página") revoked = true
          return Response.json({ messages: revokeAt === "página" ? [] : [{ id: "1" }], ...(revokeAt === "página" && { nextPageToken: "segunda" }) })
        }
        const full = url.searchParams.get("format") === "full"
        if ((full && revokeAt === "cuerpo") || (!full && revokeAt === "metadatos")) revoked = true
        return Response.json({ id: "1", internalDate: String(+since), payload: {
          headers: [{ name: "From", value: banco }, { name: "Subject", value: "Transferencia enviada" }],
          mimeType: "text/plain", ...(full && { body: { attachmentId: "cuerpo" } }),
        } })
      })
      const guard = async () => { if (revoked) throw new Error("Permiso revocado") }
      const read = method === "transferencias"
        ? api.listTransferMessages(since, until, [banco], accepts, guard)
        : api.listMessagesSince(since, until, [banco], undefined, accepts, guard)
      await assert.rejects(read, /Permiso revocado/)
      assert.equal(calls.some(path => path.includes("attachments")), false)
      if (revokeAt === "metadatos") assert.equal(calls.some(path => path.includes("format=full")), false)
      if (revokeAt === "listado" || revokeAt === "página") assert.equal(calls.length, 1)
    })
  }
}

test("Gmail descarga solo el cuerpo elegido aunque dos correos se reciban en el mismo instante", async () => {
  const full: string[] = []
  const api = createGmailApi(async (path) => {
    const url = new URL(path, "https://gmail.test/")
    if (url.pathname === "/messages") return Response.json({ messages: [{id:"otro"}, {id:"elegido"}] })
    const id = url.pathname.split("/").at(-1)!
    if (url.searchParams.get("format") === "full") full.push(id)
    else assert.ok(url.searchParams.getAll("metadataHeaders").includes("Message-ID"))
    return Response.json({ id, labelIds: [], internalDate: String(+since),
      payload: { headers: [
        {name:"From",value:banco}, {name:"Subject",value:"Transferencia enviada"},
        {name:"Message-ID",value:"<" + id + "@example.test>"},
      ], mimeType:"text/plain",body:{data:Buffer.from("comprobante").toString("base64url")} } })
  })
  const result = await api.listTransferMessages(since, until, [banco], m => m.internetMessageId === "<elegido@example.test>")
  assert.deepEqual(restriccionesAvisos(["elegido"], result), [])
  assert.deepEqual(full, ["elegido"])
})

test("Al suspender la lectura mientras Gmail pide esperar, nadie vuelve a pedir el cuerpo del aviso", async () => {
  let suspended = false
  const attempts: string[] = []
  const api = createGmailApi(async path => {
    const url = new URL(path, "https://gmail.test/")
    if (url.pathname === "/messages") return Response.json({ messages: [{id:"aviso"}] })
    if (url.searchParams.get("format") === "full") {
      attempts.push("aviso")
      return new Response(null, {status:429})
    }
    return Response.json({ id:"aviso", internalDate: String(+since), payload: {
      headers: [{name:"From",value:banco},{name:"Subject",value:"Transferencia enviada"}],
    }})
  }, async () => { suspended = true })
  const guard = async () => { if (suspended) throw new Error("Lectura suspendida") }
  await assert.rejects(api.listTransferMessages(since, until, [banco], accepts, guard), /Lectura suspendida/)
  assert.deepEqual(restriccionesAvisos(["aviso"], attempts.map(id => ({id}))), [])
})
