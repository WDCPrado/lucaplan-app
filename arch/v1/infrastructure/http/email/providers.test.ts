import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import type {
  BankEmailMessage,
  BankMailProvider,
} from "../../../domain/finance/email-connection.domain.ts"
import {
  availableEmailProviders,
  emailProviderByKey,
  makeMailRouter,
  UnknownEmailProviderError,
  type EmailProviderDefinition,
} from "./providers.ts"

function spyMail(tag: string, calls: string[]): BankMailProvider {
  return {
    async listMessagesSince(mailboxId) {
      calls.push(`${tag}:listMessagesSince:${mailboxId}`)
      return []
    },
    async lastMessageDate(mailboxId) {
      calls.push(`${tag}:lastMessageDate:${mailboxId}`)
      return null
    },
    async startDelta(mailboxId) {
      calls.push(`${tag}:startDelta:${mailboxId}`)
      return `${tag}-delta`
    },
    async runDelta(mailboxId) {
      calls.push(`${tag}:runDelta:${mailboxId}`)
      return { messages: [] as BankEmailMessage[], deltaLink: `${tag}-delta` }
    },
    async fetchMessage(mailboxId) {
      calls.push(`${tag}:fetchMessage:${mailboxId}`)
      return null
    },
    async ensureSubscription(mailboxId) {
      calls.push(`${tag}:ensureSubscription:${mailboxId}`)
      return tag === "gmailish"
        ? null
        : { subscriptionId: `${tag}-sub`, expiresAt: new Date("2026-09-01") }
    },
    async deleteSubscription(mailboxId) {
      calls.push(`${tag}:deleteSubscription:${mailboxId}`)
    },
  }
}

const oauth = (configured: boolean) => ({
  isConfigured: async () => configured,
  authorization: async () => ({
    url: "https://example.test/authorize",
    pkceVerifier: "verifier",
    secureCookie: true,
  }),
  exchangeCode: async () => ({ refreshToken: null, emailAddress: null }),
})

const registryOf = (calls: string[]): EmailProviderDefinition[] => [
  {
    key: "outlook",
    name: "Outlook",
    notConfiguredError: "falta OUTLOOK_CLIENT_ID",
    oauth: oauth(true),
    mail: spyMail("outlook", calls),
  },
  {
    key: "gmailish",
    name: "Proveedor sin webhook",
    notConfiguredError: "falta GMAIL_CLIENT_ID",
    oauth: oauth(false),
    mail: spyMail("gmailish", calls),
  },
]

const providerOf: Record<string, string> = {
  "mbx-out": "outlook",
  "mbx-gm": "gmailish",
  "mbx-raro": "proveedor-que-ya-no-existe",
}

const router = (calls: string[]) =>
  makeMailRouter(async (id) => providerOf[id], registryOf(calls))

test("cada buzón se atiende con el adapter de SU proveedor", async () => {
  const calls: string[] = []
  const mail = router(calls)
  await mail.startDelta("mbx-out", new Date("2026-07-01"))
  await mail.startDelta("mbx-gm", new Date("2026-07-01"))
  assert.deepEqual(calls, [
    "outlook:startDelta:mbx-out",
    "gmailish:startDelta:mbx-gm",
  ])
})

test("el buzón manda en TODOS los métodos del port, no solo en el primero", async () => {
  const calls: string[] = []
  const mail = router(calls)
  await mail.listMessagesSince("mbx-gm", new Date("2026-07-01"))
  await mail.lastMessageDate(
    "mbx-gm",
    ["banco@example.test"],
    new Date(),
    new Date()
  )
  await mail.runDelta("mbx-gm", "delta")
  await mail.fetchMessage("mbx-gm", "msg-1")
  await mail.ensureSubscription("mbx-gm")
  await mail.deleteSubscription("mbx-gm")
  assert.equal(
    calls.every((c) => c.startsWith("gmailish:")),
    true,
    `algún método se fue al adapter equivocado: ${calls.join(", ")}`
  )
  assert.equal(calls.length, 6)
})

test("el resultado del adapter vuelve tal cual al llamador", async () => {
  const calls: string[] = []
  const mail = router(calls)
  assert.equal(await mail.startDelta("mbx-out", new Date()), "outlook-delta")
  assert.equal(await mail.ensureSubscription("mbx-gm"), null)
  assert.deepEqual(await mail.ensureSubscription("mbx-out"), {
    subscriptionId: "outlook-sub",
    expiresAt: new Date("2026-09-01"),
  })
})

test("un buzón con un proveedor fuera del catálogo falla en vez de caer en otro adapter", async () => {
  const calls: string[] = []
  await assert.rejects(
    () => router(calls).startDelta("mbx-raro", new Date()),
    UnknownEmailProviderError
  )
  assert.deepEqual(calls, [], "no debió llamarse a ningún adapter")
})

test("emailProviderByKey devuelve el del catálogo y lanza con una clave desconocida", () => {
  const registry = registryOf([])
  assert.equal(
    emailProviderByKey("gmailish", registry).name,
    "Proveedor sin webhook"
  )
  assert.throws(
    () => emailProviderByKey("yahoo", registry),
    UnknownEmailProviderError
  )
})

test("availableEmailProviders marca cuáles tiene configurados el servidor", async () => {
  assert.deepEqual(await availableEmailProviders(registryOf([])), [
    { key: "outlook", name: "Outlook", configured: true },
    { key: "gmailish", name: "Proveedor sin webhook", configured: false },
  ])
})

test("el proveedor del buzón se consulta UNA vez por router, no por llamada", async () => {
  const calls: string[] = []
  let consultas = 0
  const mail = makeMailRouter(async (id) => {
    consultas++
    return providerOf[id]
  }, registryOf(calls))

  await mail.fetchMessage("mbx-out", "m1")
  await mail.fetchMessage("mbx-out", "m2")
  await mail.fetchMessage("mbx-out", "m3")
  assert.equal(consultas, 1)

  await mail.fetchMessage("mbx-gm", "m4")
  assert.equal(consultas, 2)
})

test("llamadas en paralelo sobre el mismo buzón comparten una sola consulta", async () => {
  const calls: string[] = []
  let consultas = 0
  const mail = makeMailRouter(async (id) => {
    consultas++
    await new Promise((r) => setTimeout(r, 5))
    return providerOf[id]
  }, registryOf(calls))

  await Promise.all([
    mail.fetchMessage("mbx-out", "m1"),
    mail.fetchMessage("mbx-out", "m2"),
    mail.fetchMessage("mbx-out", "m3"),
  ])
  assert.equal(consultas, 1)
})

test("un router nuevo vuelve a consultar: la caché no cruza operaciones", async () => {
  const calls: string[] = []
  let proveedor = "outlook"
  let consultas = 0
  const nuevoRouter = () =>
    makeMailRouter(async () => {
      consultas++
      return proveedor
    }, registryOf(calls))

  await nuevoRouter().startDelta("mbx-out", new Date())
  proveedor = "gmailish"
  await nuevoRouter().startDelta("mbx-out", new Date())

  assert.equal(consultas, 2)
  assert.deepEqual(calls, [
    "outlook:startDelta:mbx-out",
    "gmailish:startDelta:mbx-out",
  ])
})

test("una consulta que falla no queda cacheada", async () => {
  const calls: string[] = []
  let intentos = 0
  const mail = makeMailRouter(async () => {
    intentos++
    if (intentos === 1) throw new Error("la base no respondió")
    return "outlook"
  }, registryOf(calls))

  await assert.rejects(() => mail.startDelta("mbx-out", new Date()))
  assert.equal(await mail.startDelta("mbx-out", new Date()), "outlook-delta")
  assert.equal(intentos, 2)
})

function restriccionesResultado(esperado: unknown, real: unknown) {
  return esperado === real ? [] : ["El router sustituyó el resultado del proveedor"]
}

function restriccionesFallo(motivo: string, error: unknown) {
  return error instanceof Error && error.message === motivo
    ? [] : ["El router ocultó la falta de soporte del proveedor"]
}

test("Modelo · el router conserva la identidad del resultado del proveedor", () => {
  const resultado: unknown[] = []
  if (!isDeepStrictEqual(restriccionesResultado(resultado, resultado), []))
    throw new Error("Se conserva la misma respuesta")
  if (!isDeepStrictEqual(restriccionesResultado(resultado, []), ["El router sustituyó el resultado del proveedor"]))
    throw new Error("Copiar la respuesta cambia su identidad")
})

test("Modelo · un proveedor sin búsqueda histórica falla de forma explícita", () => {
  if (!isDeepStrictEqual(restriccionesFallo("Sin soporte", new Error("Sin soporte")), []))
    throw new Error("El error explica la falta de soporte")
  if (!isDeepStrictEqual(restriccionesFallo("Sin soporte", null), ["El router ocultó la falta de soporte del proveedor"]))
    throw new Error("Una respuesta vacía no debe ocultar el error")
})

test("la búsqueda histórica conserva buzón, rango, remitentes y validador al pasar al proveedor", async () => {
  const registry = registryOf([])
  const since = new Date("2026-07-01")
  const until = new Date("2026-08-01")
  const senders = ["banco@example.test"]
  const accepts = () => true
  const result: BankEmailMessage[] = []
  registry[1].mail.listTransferMessages = async (...args) => {
    assert.deepEqual(args, ["mbx-gm", since, until, senders, accepts])
    return result
  }
  const mail = makeMailRouter(async () => "gmailish", registry)
  const real = await mail.listTransferMessages!("mbx-gm", since, until, senders, accepts)
  assert.deepEqual(restriccionesResultado(result, real), [])
  assert.equal(real, result)
})

test("un proveedor sin búsqueda histórica falla sin iniciar la sincronización habitual", async () => {
  const calls: string[] = []
  const mail = router(calls)
  const pending = mail.listTransferMessages!("mbx-out", new Date("2026-07-01"), new Date("2026-08-01"), ["banco@example.test"], () => true)
  const error: unknown = await pending.catch((error: unknown) => error)
  assert.deepEqual(restriccionesFallo("El proveedor no admite buscar transferencias históricas", error), [])
  await assert.rejects(pending, /no admite buscar transferencias/)
  assert.deepEqual(calls, [])
})

for (const filtered of [false, true]) {
  test(`El router ${filtered ? "propaga el filtro de metadatos" : "conserva los argumentos anteriores cuando no hay filtro"}`, async () => {
    const registry = registryOf([])
    const since = new Date("2026-07-01")
    const until = new Date("2026-08-01")
    const senders = ["banco@example.test"]
    const progress = () => {}
    const accepts = () => true
    const calls: unknown[][] = []
    registry[0].mail.listMessagesSince = async (...args) => { calls.push(args); return [] }
    registry[0].mail.runDelta = async (...args) => { calls.push(args); return { messages: [], deltaLink: "next" } }
    registry[0].mail.fetchMessage = async (...args) => { calls.push(args); return null }
    const mail = makeMailRouter(async () => "outlook", registry)
    await mail.listMessagesSince("mbx-out", since, until, senders, progress, filtered ? accepts : undefined)
    await mail.runDelta("mbx-out", "delta", senders, filtered ? accepts : undefined)
    const result = await mail.fetchMessage("mbx-out", "message", filtered ? accepts : undefined)
    assert.deepEqual(restriccionesResultado(null, result), [])
    const extra = filtered ? [accepts] : []
    assert.deepEqual(calls, [
      ["mbx-out", since, until, senders, progress, ...extra],
      ["mbx-out", "delta", senders, ...extra],
      ["mbx-out", "message", ...extra],
    ])
  })
}

test("El router conserva la guarda async en lecturas y recuperación", async () => {
  const guard = async () => {}
  const calls: unknown[][] = []
  const registry = [{ key: "gmail", mail: {
    listTransferMessages: async (...args: unknown[]) => { calls.push(args); return [] },
    listMessagesSince: async (...args: unknown[]) => { calls.push(args); return [] },
  } }] as unknown as import("./providers.ts").EmailProviderRegistry
  const mail = makeMailRouter(async () => "gmail", registry)
  const since = new Date("2026-07-01")
  const until = new Date("2026-08-01")
  await mail.listTransferMessages!("mailbox", since, until, ["banco@example.test"], () => true, guard)
  await mail.listMessagesSince("mailbox", since, until, ["banco@example.test"], undefined, undefined, guard)
  assert.equal(calls.length, 2)
  assert.equal(calls.every(args => args.at(-1) === guard), true)
})


for (const guarded of [false, true]) {
  test(`El router conserva candidatos y lectura diferida ${guarded ? "con guarda" : "sin guarda"}`, async () => {
    const registry = registryOf([])
    const since = new Date("2026-07-01")
    const until = new Date("2026-08-01")
    const senders = ["banco@example.test"]
    const accepts = () => true
    const guard = async () => {}
    let reads = 0
    const candidates = [{ header: { id: "aviso", internetMessageId: null, receivedAt: since, from: senders[0], subject: "Compra" }, read: async () => { reads++; return null } }]
    registry[1].mail.listNoticeCandidates = async (...args) => {
      assert.deepEqual(args, ["mbx-gm", since, until, senders, accepts, ...(guarded ? [guard] : [])])
      return candidates
    }
    const mail = makeMailRouter(async () => "gmailish", registry)
    const result = await mail.listNoticeCandidates!("mbx-gm", since, until, senders, accepts, guarded ? guard : undefined)
    assert.deepEqual(restriccionesResultado(candidates, result), [])
    assert.equal(reads, 0)
    await result[0].read()
    assert.equal(reads, 1)
  })
}

test("El router avisa si el proveedor no enumera avisos sin descargar los cuerpos", async () => {
  const calls: string[] = []
  const pending = router(calls).listNoticeCandidates!("mbx-out", new Date("2026-07-01"), new Date("2026-08-01"), ["banco@example.test"], () => true)
  const error: unknown = await pending.catch((error: unknown) => error)
  assert.deepEqual(restriccionesFallo("El proveedor no admite enumerar avisos antes de leerlos", error), [])
  assert.deepEqual(calls, [])
})
