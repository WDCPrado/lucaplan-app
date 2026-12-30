import test from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { createOpenaiEmailReader } from "./openai-email-reader.provider.ts"

const input = { bank: "bice", words: ["cargo", "cuenta"], evidence: [] }
const proposal = {
  kind: "skip",
  source: null,
  amount: null,
  date: null,
  instrument: null,
  cashAccount: null,
  cashAmount: null,
  paymentTarget: null,
}

function restriccionesTransporte(
  expected: { sent: boolean; rejected: boolean },
  actual: { sent: boolean; rejected: boolean }
): string[] {
  const failures: string[] = []
  if (expected.sent !== actual.sent)
    failures.push("La clave solo se envía al proveedor autorizado")
  if (expected.rejected !== actual.rejected)
    failures.push("Una respuesta fallida no se acepta como lectura")
  return failures
}

test("Modelo · El transporte autoriza el envío y rechaza respuestas fallidas", () => {
  if (
    !isDeepStrictEqual(
      restriccionesTransporte(
        { sent: true, rejected: false },
        { sent: true, rejected: false }
      ),
      []
    )
  )
    throw new Error(
      "El transporte autorizado debe aceptar una respuesta válida"
    )
  if (
    !isDeepStrictEqual(
      restriccionesTransporte(
        { sent: false, rejected: true },
        { sent: true, rejected: false }
      ),
      [
        "La clave solo se envía al proveedor autorizado",
        "Una respuesta fallida no se acepta como lectura",
      ]
    )
  )
    throw new Error(
      "El modelo debe detectar el envío indebido y la aceptación indebida"
    )
})

async function transportOutcome(
  reading: Promise<unknown>,
  wasSent: () => boolean
) {
  try {
    const value = await reading
    return { sent: wasSent(), rejected: false, value }
  } catch (error) {
    return { sent: wasSent(), rejected: true, error }
  }
}

function verifyRequest(
  url: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1]
) {
  assert.equal(url, "https://api.openai.com/v1/chat/completions")
  assert.equal(init?.redirect, "error")
  assert.ok(init?.signal)
  const request = JSON.parse(String(init?.body))
  assert.equal(request.model, "gpt-6-luna")
  assert.equal(request.temperature, 0)
  assert.equal(request.reasoning_effort, "none")
  assert.equal(request.store, false)
  assert.equal(request.response_format.type, "json_schema")
  assert.equal(request.response_format.json_schema.strict, true)
  assert.equal(
    request.response_format.json_schema.schema.additionalProperties,
    false
  )
  const rules = request.messages[0].content
  assert.match(rules, /credit \([^)]*ha enviado[^)]*ha efectuado/)
  assert.match(rules, /order \([^)]*ha instruido/)
  assert.doesNotMatch(rules, /order \([^)]*ha (?:enviado|efectuado)/)
  assert.deepEqual(JSON.parse(request.messages[1].content), input)
}

test("Luna usa únicamente el endpoint y modelo autorizados con esquema estricto y sin guardar", async () => {
  let sent = false
  const reader = createOpenaiEmailReader(
    async () => ({ apiKey: "clave-ficticia" }),
    async (url, init) => {
      sent = true
      verifyRequest(url, init)
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(proposal) },
          },
        ],
      })
    }
  )
  const actual = await transportOutcome(reader.read(input), () => sent)
  assert.deepEqual(
    restriccionesTransporte({ sent: true, rejected: false }, actual),
    []
  )
  assert.deepEqual(actual.value, proposal)
})

test("Luna rechaza HTTP fallido, truncado, rechazo del modelo, JSON roto y respuesta excesiva", async () => {
  const responses = [
    new Response("fallo", { status: 503 }),
    Response.json({
      choices: [{ finish_reason: "length", message: { content: "{}" } }],
    }),
    Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: { refusal: "rechazo", content: "{}" },
        },
      ],
    }),
    new Response("{"),
    new Response("x".repeat(32_001)),
  ]
  for (const response of responses) {
    let sent = false
    const reader = createOpenaiEmailReader(
      async () => ({ apiKey: "ficticia" }),
      async () => {
        sent = true
        return response
      }
    )
    const reading = reader.read(input)
    const actual = await transportOutcome(reading, () => sent)
    assert.deepEqual(
      restriccionesTransporte({ sent: true, rejected: true }, actual),
      []
    )
    await assert.rejects(reading)
  }
})

test("No envía a OpenAI una clave configurada para otro proveedor", async () => {
  let sent = false
  const reader = createOpenaiEmailReader(
    async () => ({ apiKey: "simulada", baseUrl: "https://otro.invalid/v1" }),
    async () => {
      sent = true
      return new Response("rechazado")
    }
  )
  let rejected = false
  await assert.rejects(
    reader.read(input).catch((error) => {
      rejected = true
      throw error
    }),
    /requiere la API de OpenAI/
  )
  assert.deepEqual(
    restriccionesTransporte(
      { sent: false, rejected: true },
      { sent, rejected }
    ),
    []
  )
  assert.equal(sent, false)
})

test("Si se suspende la lectura mientras se carga la configuración, no se envía evidencia ni se gastan créditos", async () => {
  let suspended = false
  let sent = false
  const reader = createOpenaiEmailReader(
    async () => {
      suspended = true
      return { apiKey: "ficticia" }
    }, async () => { sent = true; return new Response(null, {status: 503}) }
  )
  const guard = async () => { if (suspended) throw new Error("Lectura suspendida") }
  const result = await transportOutcome(reader.read(input, guard), () => sent)
  assert.deepEqual(restriccionesTransporte({sent:false, rejected:true}, result), [])
})
