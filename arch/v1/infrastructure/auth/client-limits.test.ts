import assert from "node:assert/strict"
import test from "node:test"
import { isDeepStrictEqual } from "node:util"
import { oauthProvider } from "@better-auth/oauth-provider"
import { betterAuth } from "better-auth"
import { memoryAdapter } from "better-auth/adapters/memory"
import { jwt } from "better-auth/plugins"
import { createTokenLimit } from "./client-limits.ts"
import { createLoginCodePlugin } from "./login-code.ts"

const origin = "https://luca.example.test"
const railway = { RAILWAY_ENVIRONMENT_NAME: "production" }

type Pedido = { ip?: string; headers?: Record<string, string>; path?: string }

function servidor(env: { RAILWAY_ENVIRONMENT_NAME?: string }, enabled = true) {
  const limite = createTokenLimit(env)
  const now = new Date()
  const sent: string[] = []
  const db: Record<string, Record<string, unknown>[]> = {
    user: [{ id: "u1", name: "Persona", email: "persona@example.com", emailVerified: true, createdAt: now, updatedAt: now }],
    session: [], account: [], verification: [], jwks: [], oauthClient: [],
  }
  const auth = betterAuth({
    baseURL: origin,
    secret: "wdc308-test-secret-only-not-a-real-secret-123456",
    database: memoryAdapter(db),
    rateLimit: { enabled, ...limite.rateLimit },
    logger: { disabled: true },
    plugins: [
      limite.plugin,
      jwt(),
      oauthProvider({ loginPage: "/login", consentPage: "/consent", silenceWarnings: { oauthAuthServerConfig: true, openidConfig: true } }),
      createLoginCodePlugin({ async send(_email, code) { sent.push(code) } }, { NODE_ENV: "production" }),
    ],
  })
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    auth.handler(new Request(`${origin}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, ...headers },
      body: JSON.stringify(body),
    }))
  const renovar = async ({ ip, headers = {} }: Pedido) =>
    (await post(
      "/oauth2/token",
      { grant_type: "refresh_token", refresh_token: "token-ficticio", client_id: "cliente-ficticio" },
      { ...headers, ...(ip ? { "x-real-ip": ip } : {}) }
    )).status
  return { db, sent, post, renovar }
}

let red = 0
const ipNueva = () => `198.18.${Math.floor(++red / 250)}.${(red % 250) + 1}`

type Cliente = { confiable: boolean; pedidos: number; pedido: (i: number) => Pedido }

async function renovaciones(
  { renovar }: ReturnType<typeof servidor>,
  entrada: { clientes: Cliente[] }
) {
  const aceptadas: number[] = []
  for (const { pedidos, pedido } of entrada.clientes) {
    let total = 0
    for (let i = 0; i < pedidos; i++) if ((await renovar(pedido(i))) !== 429) total++
    aceptadas.push(total)
  }
  return { aceptadas }
}

function restriccionesLimite(
  entrada: { clientes: { confiable: boolean; pedidos: number }[] },
  salida: { aceptadas: number[] }
) {
  const violaciones: string[] = []
  entrada.clientes.forEach(({ confiable, pedidos }, i) => {
    if (confiable && salida.aceptadas[i] !== Math.min(pedidos, 120))
      violaciones.push("Cada IP reconocida tiene sus propias 120 renovaciones por minuto")
  })
  const compartidas = entrada.clientes.reduce((n, c, i) => n + (c.confiable ? 0 : salida.aceptadas[i]), 0)
  const pedidas = entrada.clientes.reduce((n, c) => n + (c.confiable ? 0 : c.pedidos), 0)
  if (compartidas !== Math.min(pedidas, 20))
    violaciones.push("Quienes no tienen una IP confiable comparten 20 renovaciones por minuto")
  return violaciones
}

test("Modelo · cada IP reconocida tiene 120 renovaciones y las no reconocidas comparten 20", () => {
  const entrada = { clientes: [{ confiable: true, pedidos: 121 }, { confiable: false, pedidos: 15 }, { confiable: false, pedidos: 15 }] }
  if (!isDeepStrictEqual(restriccionesLimite(entrada, { aceptadas: [120, 15, 5] }), []))
    throw new Error("120 propias y 20 compartidas cumplen el límite")
  if (!isDeepStrictEqual(restriccionesLimite(entrada, { aceptadas: [20, 15, 15] }), [
    "Cada IP reconocida tiene sus propias 120 renovaciones por minuto",
    "Quienes no tienen una IP confiable comparten 20 renovaciones por minuto",
  ])) throw new Error("El modelo debe detectar el límite antiguo y uno compartido más amplio")
})

test("Dado un asistente que renueva su conexión en cada llamada, cuando llega desde una IP reconocida, entonces se aceptan 120 por minuto y la 121 se rechaza, sin afectar a otra IP", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-30T12:00:00Z") })
  const app = servidor(railway)
  const [una, otra] = [ipNueva(), ipNueva()]
  const entrada = {
    clientes: [una, otra].map((ip) => ({ confiable: true, pedidos: 121, pedido: () => ({ ip }) })),
  }
  const salida = await renovaciones(app, entrada)
  assert.deepEqual(restriccionesLimite(entrada, salida), [], String(salida.aceptadas))
  t.mock.timers.tick(59_000)
  assert.equal(await app.renovar({ ip: una }), 429)
  t.mock.timers.tick(1_000)
  assert.notEqual(await app.renovar({ ip: una }), 429)
})

test("Dado que no hay una IP confiable, cuando faltan o se falsifican las cabeceras, entonces todos comparten el límite de 20", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-30T13:00:00Z") })
  const casos: [string, { RAILWAY_ENVIRONMENT_NAME?: string }, (i: number) => Pedido][] = [
    ["Railway sin IP", railway, () => ({})],
    ["Railway con X-Forwarded-For de varios saltos", railway, (i) => ({ headers: { "x-forwarded-for": `203.0.113.${i}, 198.51.100.1` } })],
    ["Railway con CF-Connecting-IP inventado", railway, (i) => ({ headers: { "cf-connecting-ip": `203.0.113.${i}` } })],
    ["Railway con texto en vez de IP", railway, (i) => ({ ip: `cliente-${i}` })],
    ["Railway con una IPv6 de zona", railway, (i) => ({ ip: `fe80::${i + 1}%eth0` })],
    ["Railway con varias IP en la cabecera", railway, (i) => ({ ip: `203.0.113.${i}, 198.51.100.1` })],
    ["fuera de Railway con X-Real-IP inventado", {}, (i) => ({ ip: `203.0.113.${i}` })],
  ]
  for (const [nombre, env, pedido] of casos) {
    t.mock.timers.tick(60_000)
    const entrada = { clientes: [{ confiable: false, pedidos: 25, pedido }] }
    const salida = await renovaciones(servidor(env), entrada)
    assert.deepEqual(restriccionesLimite(entrada, salida), [], `${nombre}: ${salida.aceptadas}`)
  }
})

test("Dado un cliente con IPv6, cuando cambia de dirección dentro de su misma red, entonces conserva un solo límite", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-30T14:00:00Z") })
  const entrada = {
    clientes: [{
      confiable: true,
      pedidos: 125,
      pedido: (i: number) => ({ ip: `2001:db8:1:1::${(i + 1).toString(16)}` }),
    }],
  }
  const salida = await renovaciones(servidor(railway), entrada)
  assert.deepEqual(restriccionesLimite(entrada, salida), [], String(salida.aceptadas))
})

test("Dado dos clientes IPv4 escritos como IPv6, cuando uno agota su límite, entonces el otro conserva el suyo", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-30T14:10:00Z") })
  const entrada = {
    clientes: ["::ffff:198.51.100.1", "::ffff:203.0.113.9"].map((ip) => ({ confiable: true, pedidos: 121, pedido: () => ({ ip }) })),
  }
  const salida = await renovaciones(servidor(railway), entrada)
  assert.deepEqual(restriccionesLimite(entrada, salida), [], String(salida.aceptadas))
})

test("Dado mil clientes activos, cuando llegan más IP nuevas, entonces comparten 20, los activos conservan su límite y el cupo se libera al minuto", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-30T14:20:00Z") })
  const app = servidor(railway)
  const activos = Array.from({ length: 1000 }, ipNueva)
  for (const ip of activos) await app.renovar({ ip })
  const nuevos = { clientes: [{ confiable: false, pedidos: 25, pedido: () => ({ ip: ipNueva() }) }] }
  const salida = await renovaciones(app, nuevos)
  assert.deepEqual(restriccionesLimite(nuevos, salida), [], String(salida.aceptadas))
  assert.notEqual(await app.renovar({ ip: activos[0] }), 429)
  t.mock.timers.tick(60_000)
  const despues = { clientes: [{ confiable: true, pedidos: 25, pedido: () => ({ ip: "198.51.100.77" }) }] }
  assert.deepEqual(restriccionesLimite(despues, await renovaciones(app, despues)), [])
})

test("Dado un asistente que renueva sin pausas dentro del límite, cuando pasan varios minutos, entonces nunca se le rechaza", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-30T14:30:00Z") })
  const ip = ipNueva()
  const pedido = () => {
    t.mock.timers.tick(1_000)
    return { ip }
  }
  const entrada = { clientes: Array(5).fill({ confiable: true, pedidos: 60, pedido }) }
  const salida = await renovaciones(servidor(railway), entrada)
  assert.deepEqual(restriccionesLimite(entrada, salida), [], String(salida.aceptadas))
})

function restriccionesTopeCompartido(tope: number, estados: number[]) {
  return estados.indexOf(429) === tope
    ? []
    : ["El tope compartido no cambia aunque cada pedido venga de otra IP"]
}

test("Modelo · un tope compartido rechaza el primer pedido que lo supera", () => {
  if (!isDeepStrictEqual(restriccionesTopeCompartido(3, [200, 200, 200, 429]), []))
    throw new Error("Tres aceptados y el cuarto rechazado cumplen un tope de 3")
  if (!isDeepStrictEqual(restriccionesTopeCompartido(3, [200, 200, 200, 200]), [
    "El tope compartido no cambia aunque cada pedido venga de otra IP",
  ])) throw new Error("El modelo debe detectar un tope que dejó de ser compartido")
})

test("Dado que solo cambia la renovación del asistente, cuando llegan muchas IP a registrar asistentes o pedir códigos, entonces conservan su tope compartido", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-30T15:00:00Z") })
  const { post } = servidor(railway)
  const desdeOtrasIp = async (path: string, body: object, tope: number) => {
    const estados: number[] = []
    for (let i = 0; i <= tope; i++)
      estados.push((await post(path, body, { "x-real-ip": ipNueva() })).status)
    return estados
  }
  for (const [path, body, tope] of [
    ["/oauth2/register", { redirect_uris: ["https://asistente.example.test/callback"] }, 5],
    ["/email-otp/send-verification-otp", { email: "persona@example.com", type: "sign-in" }, 3],
  ] as const) {
    const estados = await desdeOtrasIp(path, body, tope)
    assert.deepEqual(restriccionesTopeCompartido(tope, estados), [], `${path}: ${estados}`)
  }
})

test("Dado un inicio de sesión en Railway, cuando se crea la sesión, entonces la IP no se guarda", async () => {
  const { db, sent, post } = servidor(railway, false)
  const headers = { "x-real-ip": ipNueva() }
  await post("/email-otp/send-verification-otp", { email: "persona@example.com", type: "sign-in" }, headers)
  await new Promise((r) => setImmediate(r))
  const res = await post("/sign-in/email-otp", { email: "persona@example.com", otp: sent[0] }, headers)
  assert.equal(res.status, 200)
  assert.equal(db.session.length, 1)
  assert.equal(JSON.stringify(db.session).includes(headers["x-real-ip"]), false)
})
