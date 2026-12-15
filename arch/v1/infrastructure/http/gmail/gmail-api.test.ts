import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { EmailDeltaExpiredError } from "../../../domain/finance/email-connection.domain.ts"

const banco = "enviodigital@bancochile.cl"
const desde = new Date("2026-07-01T00:00:00.000Z")
const hasta = new Date("2026-07-31T23:59:59.999Z")
const cursor = "9007199254740993"
const siguiente = "9007199254740999"
const pagina = "otra+página/2="

type Lectura = { id: string; formato: string }

function restriccionesLecturas(permitidos: string[], lecturas: Lectura[]) {
  const errores = []
  const revisados = new Set<string>()
  for (const { id, formato } of lecturas) {
    if (formato === "metadata") revisados.add(id)
    else if (formato === "full" || formato === "raw") {
      if (!permitidos.includes(id)) errores.push("Se descargó un cuerpo ajeno")
      else if (!revisados.has(id)) errores.push("Se descargó el cuerpo antes de comprobar el remitente")
    }
  }
  return errores
}

test("Modelo · solo se descarga el cuerpo de un aviso bancario después de revisar su remitente", () => {
  const revisar = { id: "a", formato: "metadata" }
  const leer = { id: "a", formato: "full" }
  if (!isDeepStrictEqual(restriccionesLecturas(["a"], [revisar, leer]), []))
    throw new Error("Se permite leer el aviso confirmado")
  if (!isDeepStrictEqual(restriccionesLecturas([], [revisar, leer]), ["Se descargó un cuerpo ajeno"]))
    throw new Error("Consultar el remitente no autoriza a leer cualquier correo")
  if (!isDeepStrictEqual(restriccionesLecturas(["a"], [leer, revisar]), ["Se descargó el cuerpo antes de comprobar el remitente"]))
    throw new Error("Comprobar después de descargar es demasiado tarde")
})

// Gmail puede devolver coincidencias aproximadas de la búsqueda por remitente.
function buzon(listar: (ruta: string, params: URLSearchParams) => Response) {
  const lecturas: Lectura[] = []
  async function request(path: string) {
    assert.match(path, /^(messages|history|profile)([/?]|$)/)
    const [ruta, query] = path.split("?")
    const params = new URLSearchParams(query)
    if (!ruta.startsWith("messages/")) return listar(ruta, params)
    const id = ruta.slice("messages/".length)
    const formato = params.get("format") ?? "full"
    lecturas.push({ id, formato })
    const from = id === "ajeno" ? `"${banco}" <otra@example.test>` : `Banco <${banco}>`
    return Response.json({
      id,
      labelIds: ["INBOX"],
      internalDate: String(id === "a" ? desde.getTime() : hasta.getTime()),
      payload: {
        headers: [{ name: "From", value: from }, { name: "Subject", value: "Cargo en cuenta" }],
        mimeType: "text/plain",
        ...(formato === "full" && { body: { data: Buffer.from("cargo").toString("base64url") } }),
      },
    })
  }
  return { request, lecturas: () => lecturas }
}

test("Al importar el mes se traen las dos páginas de avisos sin leer un correo que solo menciona al banco", async () => {
  const { createGmailApi } = await import("./gmail-api.ts")
  const { request, lecturas } = buzon((ruta, params) => {
    assert.equal(ruta, "messages")
    const filtro = params.get("q") ?? ""
    assert.ok(filtro.includes(banco))
    assert.match(filtro, /after:/)
    assert.match(filtro, /before:/)
    if (!params.has("pageToken"))
      return Response.json({ messages: [{ id: "b" }, { id: "ajeno" }], nextPageToken: pagina })
    assert.equal(params.get("pageToken"), pagina)
    return Response.json({ messages: [{ id: "a" }] })
  })
  const mensajes = await createGmailApi(request).listMessagesSince(desde, hasta, [banco])
  assert.deepEqual(restriccionesLecturas(["a", "b"], lecturas()), [])
  assert.deepEqual(mensajes.map((m) => m.id).sort(), ["a", "b"])
})

test("Al sincronizar se importa una sola vez cada aviso nuevo y se conserva el cursor de la última página", async () => {
  const { createGmailApi } = await import("./gmail-api.ts")
  const nuevo = (id: string) => ({ message: { id, labelIds: ["INBOX"] } })
  const { request, lecturas } = buzon((ruta, params) => {
    assert.equal(ruta, "history")
    assert.equal(params.get("startHistoryId"), cursor)
    if (!params.has("pageToken"))
      return Response.json({
        history: [{ messagesAdded: [nuevo("a"), nuevo("ajeno")] }],
        nextPageToken: pagina,
        historyId: "9007199254740995",
      })
    assert.equal(params.get("pageToken"), pagina)
    return Response.json({
      history: [{ messagesAdded: [nuevo("a"), nuevo("b")], messagesDeleted: [nuevo("borrado")] }],
      historyId: siguiente,
    })
  })
  const resultado = await createGmailApi(request).runDelta(cursor, [banco])
  assert.deepEqual(restriccionesLecturas(["a", "b"], lecturas()), [])
  assert.deepEqual(resultado.messages.map((m) => m.id).sort(), ["a", "b"])
  assert.equal(resultado.deltaLink, siguiente)
})

test("Solo un historial vencido obliga a releer el buzón, un límite temporal permite reintentar", async () => {
  const { createGmailApi } = await import("./gmail-api.ts")
  async function historialVencido(status: number) {
    const api = createGmailApi(async () => new Response("contenido privado", { status }))
    const error = await api.runDelta(cursor, [banco]).catch((error: unknown) => error)
    assert.ok(error instanceof Error)
    assert.doesNotMatch(error.message, /contenido privado/)
    return error instanceof EmailDeltaExpiredError
  }
  assert.equal(await historialVencido(404), true)
  assert.equal(await historialVencido(429), false)
})

test("La primera sincronización conserva el identificador del historial del perfil sin redondearlo", async () => {
  const { createGmailApi } = await import("./gmail-api.ts")
  const api = createGmailApi(async (path) => {
    assert.equal(path.split("?")[0], "profile")
    return Response.json({ historyId: cursor })
  })
  assert.equal(await api.startDelta(), "9007199254740993")
})

test("Para ubicar el último aviso se salta una coincidencia ajena sin descargar ningún cuerpo", async () => {
  const { createGmailApi } = await import("./gmail-api.ts")
  const { request, lecturas } = buzon((ruta) => {
    assert.equal(ruta, "messages")
    return Response.json({ messages: [{ id: "ajeno" }, { id: "a" }] })
  })
  const fecha = await createGmailApi(request).lastMessageDate([banco], desde, hasta)
  assert.deepEqual(restriccionesLecturas([], lecturas()), [])
  assert.deepEqual(fecha, desde)
})

test("Un mes sin avisos no tiene fecha de última notificación", async () => {
  const { createGmailApi } = await import("./gmail-api.ts")
  const api = createGmailApi(async () => Response.json({ resultSizeEstimate: 0 }))
  assert.equal(await api.lastMessageDate([banco], desde, hasta), null)
})

test("Al activar avisos se solicita a Gmail que publique en el tema configurado", async () => {
  const { createGmailApi } = await import("./gmail-api.ts")
  const topic = "projects/demo/topics/avisos"
  const solicitudes: { topicName: string }[] = []
  const api = createGmailApi(async (path, init) => {
    assert.equal(path, "watch")
    assert.equal(init?.method, "POST")
    solicitudes.push(JSON.parse(String(init?.body)))
    return Response.json({ historyId: cursor, expiration: "1800000000123" })
  })
  await api.watch(topic)
  assert.deepEqual(solicitudes.map((s) => s.topicName), ["projects/demo/topics/avisos"])
})

test("Cuando el historial supera el límite, Gmail solicita recuperar por remitentes sin descargar mensajes ajenos", async () => {
  const { createGmailApi } = await import("./gmail-api.ts")
  const { request, lecturas } = buzon(() => Response.json({
    history: [{ messagesAdded: Array.from({ length: 2001 }, (_, i) => ({ message: { id: String(i) } })) }],
    historyId: siguiente,
  }))
  await assert.rejects(createGmailApi(request).runDelta(cursor, [banco]), EmailDeltaExpiredError)
  assert.deepEqual(restriccionesLecturas([], lecturas()), [])
  assert.equal(lecturas().length, 0)
})
