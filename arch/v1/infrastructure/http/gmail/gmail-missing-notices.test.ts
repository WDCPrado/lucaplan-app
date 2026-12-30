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

const banco = "enviodigital@bancochile.cl"
const since = new Date("2026-07-01T00:00:00Z")
const until = new Date("2026-08-01T00:00:00Z")
const body = "Compra por $ 12.345 en CAFÉ con tu tarjeta terminada en 1234 el 14/07/2026."

function correo(id: string, labels: string[], full = false) {
  return {
    id,
    labelIds: labels,
    internalDate: String(+since),
    payload: {
      headers: [{ name: "From", value: banco }, { name: "Subject", value: "Compra con Tarjeta de Crédito" }],
      mimeType: "text/plain",
      ...(full && { body: { data: Buffer.from(body).toString("base64url") } }),
    },
  }
}

for (const labels of [[], ["Label_banco"], ["CATEGORY_UPDATES"]]) {
  test(`La sincronización Gmail importa un aviso nuevo sin Recibidos con etiquetas ${JSON.stringify(labels)}`, async () => {
    const reads: string[] = []
    const api = createGmailApi(async (path) => {
      const url = new URL(path, "https://gmail.test/")
      if (url.pathname === "/history") {
        assert.equal(url.searchParams.has("labelId"), false)
        return Response.json({ history: [{ messagesAdded: [{ message: { id: "nuevo" } }] }], historyId: "200" })
      }
      const format = url.searchParams.get("format")!
      reads.push(format)
      return Response.json(correo("nuevo", labels, format === "full"))
    })
    const result = await api.runDelta("100", [banco])
    assert.deepEqual(restriccionesAvisos(["nuevo"], result), [])
    assert.deepEqual(result.messages.map((message) => message.id), ["nuevo"])
    assert.deepEqual(reads, ["metadata", "full"])
    assert.equal(result.deltaLink, "200")
  })
}

test("Al volver un aviso desde spam o papelera Gmail lo recupera por el cambio de etiqueta sin duplicar la llegada", async () => {
  const api = createGmailApi(async (path) => {
    const url = new URL(path, "https://gmail.test/")
    if (url.pathname === "/history") {
      assert.ok(url.searchParams.getAll("historyTypes").includes("labelAdded"))
      assert.ok(url.searchParams.getAll("historyTypes").includes("labelRemoved"))
      return Response.json({
        history: [{
          messagesAdded: [{ message: { id: "nuevo" } }],
          labelsAdded: [{ message: { id: "restaurado" }, labelIds: ["INBOX"] }],
          labelsRemoved: [{ message: { id: "nuevo" }, labelIds: ["SPAM"] }],
        }],
        historyId: "200",
      })
    }
    const id = url.pathname.split("/").at(-1)!
    return Response.json(correo(id, ["INBOX"], url.searchParams.get("format") === "full"))
  })
  const result = await api.runDelta("100", [banco])
  assert.deepEqual(restriccionesAvisos(["nuevo", "restaurado"], result), [])
  assert.deepEqual(result.messages.map((message) => message.id).sort(), ["nuevo", "restaurado"])
})

for (const label of ["SPAM", "TRASH", "DRAFT", "SENT", "CHAT"]) {
  test(`Gmail no descarga el cuerpo de un aviso con etiqueta ${label}`, async () => {
    let bodies = 0
    const api = createGmailApi(async (path) => {
      const url = new URL(path, "https://gmail.test/")
      if (url.pathname === "/history")
        return Response.json({ history: [{ messagesAdded: [{ message: { id: "excluido" } }] }], historyId: "200" })
      const full = url.searchParams.get("format") === "full"
      if (full) bodies++
      return Response.json(correo("excluido", ["INBOX", label], full))
    })
    const result = await api.runDelta("100", [banco])
    assert.deepEqual(restriccionesAvisos([], result), [])
    assert.deepEqual(result.messages, [])
    assert.equal(bodies, 0)
  })
}

test("Al releer un mes Gmail también busca avisos archivados y permite gastos y pagos mediante el validador", async () => {
  const requests: string[] = []
  const api = createGmailApi(async (path) => {
    const url = new URL(path, "https://gmail.test/")
    if (url.pathname === "/messages") {
      assert.equal(url.searchParams.has("labelIds"), false)
      return Response.json({ messages: [{ id: "compra" }, { id: "pago" }] })
    }
    const id = url.pathname.split("/").at(-1)!
    requests.push(id)
    const raw = correo(id, [], url.searchParams.get("format") === "full")
    raw.payload.headers[1].value = id === "compra" ? "Compra con Tarjeta de Crédito" : "Pago de Tarjeta de Crédito"
    return Response.json(raw)
  })
  const regular = await api.listMessagesSince(since, until, [banco])
  assert.deepEqual(restriccionesAvisos(["compra", "pago"], regular), [])
  assert.deepEqual(regular.map((message) => message.id), ["compra", "pago"])
  const historical = await api.listTransferMessages(since, until, [banco], (meta) => meta.subject.startsWith("Compra") || meta.subject.startsWith("Pago"))
  assert.deepEqual(historical.map((message) => message.id), ["compra", "pago"])
  assert.equal(requests.length, 8)
})

type WatchRequest = { topicName?: string; labelFilterBehavior?: string; labelIds?: string[] }

function restriccionesWatch(topic: string, expiracion: number, real: Date, request: WatchRequest) {
  const errores = []
  if (request.topicName !== topic) errores.push("Se enviaron avisos a otro tema")
  if (request.labelFilterBehavior !== "exclude" ||
    !isDeepStrictEqual(request.labelIds?.toSorted(), ["DRAFT", "SENT", "SPAM", "TRASH"]))
    errores.push("El seguimiento no cubre el buzón con sus exclusiones")
  if (+real !== expiracion) errores.push("Cambió el vencimiento del seguimiento")
  return errores
}

test("Modelo · el seguimiento cubre los avisos archivados y conserva las exclusiones y el vencimiento", () => {
  const request = { topicName: "tema", labelFilterBehavior: "exclude", labelIds: ["TRASH", "SENT", "SPAM", "DRAFT"] }
  if (!isDeepStrictEqual(restriccionesWatch("tema", 1000, new Date(1000), request), []))
    throw new Error("Se siguen todos los avisos salvo las carpetas excluidas")
  if (!isDeepStrictEqual(restriccionesWatch("tema", 1000, new Date(1000), { ...request, labelFilterBehavior: "include" }), ["El seguimiento no cubre el buzón con sus exclusiones"]))
    throw new Error("Incluir solo esas carpetas invierte el alcance")
})

test("Al renovar el seguimiento Gmail incluye las llegadas archivadas y excluye carpetas ajenas", async () => {
  let request: WatchRequest = {}
  const api = createGmailApi(async (path, init) => {
    assert.equal(path, "watch")
    const watch = JSON.parse(String(init?.body))
    request = watch
    assert.equal(watch.labelFilterBehavior, "exclude")
    assert.deepEqual(watch.labelIds.sort(), ["DRAFT", "SENT", "SPAM", "TRASH"])
    return Response.json({ historyId: "200", expiration: "1800000000000" })
  })
  const result = await api.watch("projects/demo/topics/mail")
  assert.deepEqual(restriccionesWatch("projects/demo/topics/mail", 1800000000000, result, request), [])
})

for (const historical of [false, true]) {
  test(`Gmail recupera el cuerpo MIME separado de un aviso autorizado ${historical ? "en la búsqueda histórica" : "al sincronizar"} sin descargar adjuntos ni correo ajeno`, async () => {
    const attachments: string[] = []
    const full: string[] = []
    const api = createGmailApi(async (path) => {
      const url = new URL(path, "https://gmail.test/")
      if (url.pathname === "/messages") return Response.json({ messages: [{ id: "compra" }, { id: "ajeno" }] })
      if (url.pathname === "/history") return Response.json({ history: [{ messagesAdded: [{ message: { id: "compra" } }, { message: { id: "ajeno" } }] }], historyId: "200" })
      if (url.pathname.includes("/attachments/")) {
        attachments.push(url.pathname.split("/").at(-1)!)
        return Response.json({ data: Buffer.from(body).toString("base64url") })
      }
      const id = url.pathname.split("/").at(-1)!
      const isFull = url.searchParams.get("format") === "full"
      if (isFull) full.push(id)
      const raw = correo(id, [], isFull)
      if (id === "ajeno") raw.payload.headers[0].value = "otro@example.test"
      if (!isFull) return Response.json(raw)
      return Response.json({
        ...raw,
        labelIds: undefined,
        payload: {
          headers: raw.payload.headers,
          mimeType: "multipart/mixed",
          parts: [
            { mimeType: "text/html", filename: "cartola.html", body: { attachmentId: "archivo" } },
            { mimeType: "text/html", headers: [{ name: "Content-Disposition", value: "attachment" }], body: { attachmentId: "comprobante-adjunto" } },
            { mimeType: "message/rfc822", parts: [{ mimeType: "text/html", body: { attachmentId: "reenviado" } }] },
            { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { attachmentId: "cuerpo" } }] },
          ],
        },
      })
    })
    const result = historical ? await api.listTransferMessages(since, until, [banco], () => true) : (await api.runDelta("100", [banco])).messages
    assert.deepEqual(restriccionesAvisos(["compra"], result), [])
    assert.deepEqual(result.map((message) => message.id), ["compra"])
    assert.equal(result[0].htmlBody, body)
    assert.deepEqual(attachments, ["cuerpo"])
    assert.deepEqual(full, ["compra"])
  })
}

for (const change of ["remitente", "asunto", "fecha", "carpeta"]) {
  test(`Si cambia ${change} tras revisar metadatos Gmail no recupera partes del cuerpo`, async () => {
    const attachments: string[] = []
    const api = createGmailApi(async (path) => {
      const url = new URL(path, "https://gmail.test/")
      if (url.pathname === "/history") return Response.json({ history: [{ messagesAdded: [{ message: { id: "aviso" } }] }], historyId: "200" })
      if (url.pathname.includes("/attachments/")) {
        attachments.push(path)
        return Response.json({ data: Buffer.from(body).toString("base64url") })
      }
      const full = url.searchParams.get("format") === "full"
      const raw = correo("aviso", [], full)
      if (!full) return Response.json(raw)
      if (change === "remitente") raw.payload.headers[0].value = "otro@example.test"
      if (change === "asunto") raw.payload.headers[1].value = "Oferta"
      if (change === "fecha") raw.internalDate = String(+until)
      if (change === "carpeta") raw.labelIds = ["SPAM"]
      return Response.json({ ...raw, payload: { ...raw.payload, body: { attachmentId: "cuerpo" } } })
    })
    const result = await api.runDelta("100", [banco])
    assert.deepEqual(restriccionesAvisos([], result), [])
    assert.deepEqual(result.messages, [])
    assert.deepEqual(attachments, [])
  })
}

for (const method of ["lista", "delta", "mensaje"]) {
  test(`Gmail filtra el asunto antes del cuerpo y lo revalida en ${method}`, async () => {
    const reads: string[] = []
    const ids = ["compra", "oferta", "cambiado"]
    const api = createGmailApi(async (path) => {
      const url = new URL(path, "https://gmail.test/")
      if (url.pathname === "/messages") return Response.json({ messages: ids.map((id) => ({ id })) })
      if (url.pathname === "/history") return Response.json({ history: [{ messagesAdded: ids.map((id) => ({ message: { id } })) }], historyId: "200" })
      const id = url.pathname.split("/").at(-1)!
      const full = url.searchParams.get("format") === "full"
      reads.push(`${id}:${full ? "cuerpo" : "metadatos"}`)
      const raw = correo(id, [], full)
      if (id === "oferta" || (id === "cambiado" && full)) raw.payload.headers[1].value = "Oferta"
      return Response.json(raw)
    })
    const accepts = (meta: { from: string; subject: string }) => meta.from === banco && meta.subject.startsWith("Compra")
    const result = method === "lista" ? await api.listMessagesSince(since, until, [banco], undefined, accepts)
      : method === "delta" ? (await api.runDelta("100", [banco], accepts)).messages
      : (await Promise.all(ids.map((id) => api.fetchMessage(id, accepts)))).filter((message) => message !== null)
    assert.deepEqual(restriccionesAvisos(["compra"], result), [])
    assert.deepEqual(result.map((message) => message.id), ["compra"])
    assert.deepEqual(reads.filter((read) => read.endsWith(":cuerpo")).sort(), ["cambiado:cuerpo", "compra:cuerpo"])
    assert.equal(reads.filter((read) => read.endsWith(":metadatos")).length, 3)
  })
}

type Recuperacion = PromiseSettledResult<{ messages: { id: string; htmlBody: string }[]; deltaLink: string }>

function restriccionesRecuperacion(hayAlternativa: boolean, resultados: Recuperacion[]) {
  const errores = []
  if (resultados.length !== 1) errores.push("La lectura debe terminar una sola vez")
  for (const resultado of resultados) {
    if (hayAlternativa && (resultado.status !== "fulfilled" || resultado.value.messages.length !== 1))
      errores.push("Se perdió el cuerpo alternativo disponible")
    if (!hayAlternativa && resultado.status !== "rejected")
      errores.push("Se entregó un cursor nuevo sin recuperar el cuerpo")
  }
  return errores
}

test("Modelo · una parte ausente permite usar otra y sin cuerpo se conserva la posibilidad de reintentar", () => {
  if (!isDeepStrictEqual(restriccionesRecuperacion(true, [{ status: "fulfilled", value: { messages: [{ id: "aviso", htmlBody: "compra" }], deltaLink: "3" } }]), []))
    throw new Error("El texto alternativo permite continuar")
  if (!isDeepStrictEqual(restriccionesRecuperacion(false, [{ status: "rejected", reason: new Error("Reintentar") }]), []))
    throw new Error("El fallo impide entregar un cursor nuevo")
  if (!isDeepStrictEqual(restriccionesRecuperacion(false, [{ status: "fulfilled", value: { messages: [], deltaLink: "3" } }]), ["Se entregó un cursor nuevo sin recuperar el cuerpo"]))
    throw new Error("Un resultado vacío no puede ocultar la pérdida del cuerpo")
})

for (const method of ["delta", "historial"])
  for (const hayAlternativa of [true, false]) {
    test(`Si Gmail devuelve 404 para el HTML separado ${hayAlternativa ? "usa el texto alternativo" : "pide reintento sin avanzar el cursor"} en ${method}`, async () => {
      const attachments: string[] = []
      const api = createGmailApi(async (path) => {
        const url = new URL(path, "https://gmail.test/")
        if (url.pathname === "/history") return Response.json({ history: [{ messagesAdded: [{ message: { id: "aviso" } }] }], historyId: "3" })
        if (url.pathname === "/messages") return Response.json({ messages: [{ id: "aviso" }] })
        if (url.pathname.includes("/attachments/")) {
          attachments.push(url.pathname.split("/").at(-1)!)
          return new Response(null, { status: 404 })
        }
        const raw = correo("aviso", [], false)
        if (url.searchParams.get("format") !== "full") return Response.json(raw)
        return Response.json({
          ...raw,
          payload: {
            headers: raw.payload.headers,
            mimeType: "multipart/mixed",
            parts: [
              { mimeType: "text/html", filename: "adjunto.html", body: { attachmentId: "archivo" } },
              { mimeType: "multipart/alternative", parts: [
                ...(hayAlternativa ? [{ mimeType: "text/plain", body: { data: Buffer.from(body).toString("base64url") } }] : []),
                { mimeType: "text/html", body: { attachmentId: "cuerpo" } },
              ] },
            ],
          },
        })
      })
      let cursor = "1"
      const lectura = method === "delta" ? api.runDelta(cursor, [banco])
        : api.listTransferMessages(since, until, [banco], () => true).then((messages) => ({ messages, deltaLink: "3" }))
      const resultados = await Promise.allSettled([lectura.then((result) => { cursor = result.deltaLink; return result })])
      assert.deepEqual(restriccionesRecuperacion(hayAlternativa, resultados), [])
      assert.deepEqual(attachments, ["cuerpo"])
      assert.equal(cursor, hayAlternativa ? "3" : "1")
      const resultado = resultados[0]
      if (hayAlternativa) {
        assert.equal(resultado.status, "fulfilled")
        if (resultado.status !== "fulfilled") throw new Error("Falta el resultado de la lectura")
        assert.equal(resultado.value.messages[0].htmlBody, body)
        assert.deepEqual(resultado.value.messages.map((message) => message.id), ["aviso"])
      } else {
        assert.equal(resultado.status, "rejected")
        if (resultado.status !== "rejected") throw new Error("La lectura debía pedir reintento")
        assert.match(resultado.reason.message, /Gmail no entregó el cuerpo del mensaje/)
      }
    })
  }
