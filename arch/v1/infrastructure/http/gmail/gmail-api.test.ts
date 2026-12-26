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

type Avance = { read: number; total: number }
function restriccionesAvance(avisosDelBanco: number, avance: Avance[]) {
  const errores = []
  if (avance.some((p) => p.total !== avisosDelBanco)) errores.push("El total incluye correos ajenos")
  if (avance.some((p, i) => p.read !== i)) errores.push("El avance salta o retrocede")
  if (avance.at(-1)?.read !== avisosDelBanco) errores.push("Terminó sin contar todos los avisos")
  return errores
}

test("Modelo · el avance parte en cero y sube de a uno hasta el total de avisos del banco", () => {
  const de = (...read: number[]) => read.map((r) => ({ read: r, total: 2 }))
  if (!isDeepStrictEqual(restriccionesAvance(2, de(0, 1, 2)), []))
    throw new Error("Leer dos avisos de dos es un avance completo")
  if (!isDeepStrictEqual(restriccionesAvance(2, de(0, 1)), ["Terminó sin contar todos los avisos"]))
    throw new Error("Falta un aviso")
})

async function avanceAlLeer(ids: string[]) {
  const { createGmailApi } = await import("./gmail-api.ts")
  const { request } = buzon(() => Response.json({ messages: ids.map((id) => ({ id })) }))
  const avance: Avance[] = []
  await createGmailApi(request).listMessagesSince(desde, hasta, [banco], (p) => avance.push(p))
  return avance
}

test("Al leer el correo, el avance cuenta los avisos del banco y no un correo ajeno", async () => {
  const avance = await avanceAlLeer(["b", "ajeno", "a"])
  assert.deepEqual(restriccionesAvance(2, avance), [])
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
    const api = createGmailApi(async () => new Response("contenido privado", { status }), async () => {})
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

type Respuesta = { status: number; reason: string }

function errorGoogle({ status, reason }: Respuesta) {
  return Response.json(
    { error: { code: status, message: "detalle privado del buzón", errors: [{ reason }], status: "PERMISSION_DENIED" } },
    { status }
  )
}

// Gmail pide bajar el ritmo con 429 o con 403 y un motivo de límite. Solo eso se reintenta,
// con espera creciente y como máximo 7 intentos; cualquier otra respuesta se entrega tal cual.
function restriccionesReintento(respuestas: Respuesta[], { llamadas, esperas }: { llamadas: number; esperas: number[] }) {
  const limita = ({ status, reason }: Respuesta) =>
    status === 429 || (status === 403 && /rate_?limit/i.test(reason))
  const errores = []
  if (llamadas > 7) errores.push("Superó el tope de intentos")
  if (respuestas.slice(0, llamadas - 1).some((r) => !limita(r)))
    errores.push("Reintentó un error que no era por límite")
  const ultima = respuestas[llamadas - 1]
  if (ultima && limita(ultima) && llamadas < 7) errores.push("Se rindió antes del tope")
  if (esperas.length !== llamadas - 1) errores.push("No esperó antes de cada reintento")
  if (esperas.some((ms, i) => i > 0 && ms <= esperas[i - 1])) errores.push("La espera no crece")
  return errores
}

test("Modelo · Gmail se reintenta solo cuando pide bajar el ritmo, con espera creciente y un tope", () => {
  const limite = { status: 403, reason: "userRateLimitExceeded" }
  const permiso = { status: 403, reason: "insufficientPermissions" }
  const ok = { status: 200, reason: "" }
  if (!isDeepStrictEqual(restriccionesReintento([limite, limite, ok], { llamadas: 3, esperas: [1000, 2000] }), []))
    throw new Error("Dos límites y luego respuesta es el camino esperado")
  if (!isDeepStrictEqual(restriccionesReintento([permiso, ok], { llamadas: 2, esperas: [1000] }), ["Reintentó un error que no era por límite"]))
    throw new Error("Un 403 de permiso no se reintenta")
  if (!isDeepStrictEqual(restriccionesReintento([limite, ok], { llamadas: 1, esperas: [] }), ["Se rindió antes del tope"]))
    throw new Error("Un límite con intentos disponibles se reintenta")
  if (!isDeepStrictEqual(restriccionesReintento([limite, limite, ok], { llamadas: 3, esperas: [2000, 1000] }), ["La espera no crece"]))
    throw new Error("La espera debe crecer")
})

async function reintentos(respuestas: Respuesta[]) {
  const { createGmailApi } = await import("./gmail-api.ts")
  const { request } = buzon(() => Response.json({ messages: [{ id: "a" }] }))
  let llamadas = 0
  const esperas: number[] = []
  const api = createGmailApi(
    async (path) => {
      if (!path.startsWith("messages?")) return request(path) // lecturas del aviso
      const respuesta = respuestas[llamadas++]
      return respuesta.status === 200 ? request(path) : errorGoogle(respuesta)
    },
    async (ms) => { esperas.push(ms) }
  )
  const resultado = await api.listMessagesSince(desde, hasta, [banco]).catch((e: unknown) => e)
  return { resultado, llamadas, esperas }
}

test("Si Gmail responde 403 por límite de tasa en el escaneo inicial, espera y trae los avisos igual", async () => {
  const limite = { status: 403, reason: "userRateLimitExceeded" }
  const respuestas = [limite, limite, { status: 200, reason: "" }]
  const real = await reintentos(respuestas)
  assert.deepEqual(restriccionesReintento(respuestas, real), [])
  assert.ok(Array.isArray(real.resultado))
  assert.deepEqual(real.resultado.map((m) => m.id), ["a"])
})

test("Un 403 de Gmail que no es por límite falla al tiro y deja el motivo sin el texto de Google", async () => {
  const permiso = { status: 403, reason: "insufficientPermissions" }
  const respuestas = [permiso]
  const real = await reintentos(respuestas)
  assert.deepEqual(restriccionesReintento(respuestas, real), [])
  assert.ok(real.resultado instanceof Error)
  assert.equal(real.resultado.message, "Gmail respondió 403 (insufficientPermissions)")
})

test("Si Gmail sigue limitando tras los reintentos, el escaneo falla con el motivo", async () => {
  const respuestas = Array.from({ length: 8 }, () => ({ status: 403, reason: "userRateLimitExceeded" }))
  const real = await reintentos(respuestas)
  assert.deepEqual(restriccionesReintento(respuestas, real), [])
  assert.ok(real.resultado instanceof Error)
  assert.equal(real.resultado.message, "Gmail respondió 403 (userRateLimitExceeded)")
  assert.ok(real.esperas.reduce((a, b) => a + b, 0) >= 60_000, "Se rindió antes de que se renovara el minuto")
})

test("Si Gmail responde 429 por demasiadas consultas, espera una vez y trae los avisos igual", async () => {
  const respuestas = [{ status: 429, reason: "rateLimitExceeded" }, { status: 200, reason: "" }]
  const real = await reintentos(respuestas)
  assert.deepEqual(restriccionesReintento(respuestas, real), [])
  assert.equal(real.llamadas, 2)
})

// Cuota de Gmail por usuario: 6.000 unidades por minuto. Un remitente cuesta 20 y un cuerpo, 60.
// Tres meses de avisos no caben en un minuto: el escaneo tiene que esperar el siguiente y terminar.
const CUOTA_POR_MINUTO = 6_000

function restriccionesEscaneo(avisos: string[], traidos: string[]) {
  const errores = []
  if (avisos.some((id) => !traidos.includes(id))) errores.push("Faltan avisos del banco")
  if (new Set(traidos).size !== traidos.length) errores.push("Un aviso se trajo dos veces")
  if (traidos.some((id) => !avisos.includes(id))) errores.push("Se trajo un aviso inexistente")
  return errores
}

test("Modelo · el escaneo inicial trae cada aviso del banco una sola vez", () => {
  if (!isDeepStrictEqual(restriccionesEscaneo(["a", "b"], ["b", "a"]), []))
    throw new Error("Traer todos los avisos en cualquier orden es válido")
  if (!isDeepStrictEqual(restriccionesEscaneo(["a", "b"], ["a"]), ["Faltan avisos del banco"]))
    throw new Error("Un escaneo a medias no sirve")
  if (!isDeepStrictEqual(restriccionesEscaneo(["a"], ["a", "a"]), ["Un aviso se trajo dos veces"]))
    throw new Error("Un aviso repetido duplicaría el movimiento")
})

// Reloj simulado: cuando todas las lecturas esperan, salta a la que despierta primero.
function relojSimulado() {
  let ahora = 0
  const dormidos: { hasta: number; despertar: () => void }[] = []
  return {
    ahora: () => ahora,
    esperar: (ms: number) => new Promise<void>((despertar) => {
      dormidos.push({ hasta: ahora + ms, despertar })
      setImmediate(() => {
        dormidos.sort((a, b) => a.hasta - b.hasta)
        const siguiente = dormidos.shift()!
        ahora = Math.max(ahora, siguiente.hasta)
        siguiente.despertar()
      })
    }),
  }
}

for (const cantidad of [74, 75, 200])
  test(`Al conectar un Gmail con ${cantidad} avisos del banco se traen todos aunque se agote la cuota del minuto`, async () => {
    const { createGmailApi } = await import("./gmail-api.ts")
    const avisos = Array.from({ length: cantidad }, (_, i) => `aviso${i}`)
    const { request } = buzon(() => Response.json({ messages: avisos.map((id) => ({ id })) }))
    const reloj = relojSimulado()
    const consumo: { en: number; unidades: number }[] = []
    const api = createGmailApi(async (path) => {
      const unidades = path.startsWith("messages?") ? 5 : path.includes("format=full") ? 60 : 20
      const ultimoMinuto = consumo.filter((c) => c.en > reloj.ahora() - 60_000)
      const usado = ultimoMinuto.reduce((total, c) => total + c.unidades, 0)
      consumo.push({ en: reloj.ahora(), unidades }) // Google también cobra los rechazos
      if (usado + unidades > CUOTA_POR_MINUTO) return errorGoogle({ status: 403, reason: "RATE_LIMIT_EXCEEDED" })
      return request(path)
    }, reloj.esperar)
    const traidos = (await api.listMessagesSince(desde, hasta, [banco])).map((m) => m.id)
    assert.deepEqual(restriccionesEscaneo(avisos, traidos), [])
  })
