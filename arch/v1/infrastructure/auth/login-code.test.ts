import { isDeepStrictEqual } from "node:util"
import assert from "node:assert/strict"
import test from "node:test"
import { betterAuth } from "better-auth"
import { memoryAdapter } from "better-auth/adapters/memory"
import { createAuthMiddleware } from "better-auth/api"
import { admin } from "better-auth/plugins"
import {
  assertLoginCodeRequest,
  createLoginCodePlugin,
  devLoginCode,
  localDemoLogin,
  localSessionOptions,
  plainLocalCookies,
  PASSWORD_DISABLED_PATHS,
} from "./login-code.ts"

function fixture({ verified = true, banned = false, rateLimit = false } = {}) {
  const now = new Date()
  const sent: { email: string; code: string }[] = []
  const db: Record<string, Record<string, unknown>[]> = {
    user: [
      {
        id: "existing-user",
        name: "Persona de prueba",
        email: "test@example.com",
        emailVerified: verified,
        banned,
        role: "USER",
        createdAt: now,
        updatedAt: now,
      },
    ],
    session: [
      {
        id: "old-session",
        token: "old-session-token",
        userId: "existing-user",
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(Date.now() + 86400000),
      },
    ],
    account: [
      {
        id: "old-account",
        accountId: "existing-user",
        userId: "existing-user",
        providerId: "credential",
        password: "old-hash",
        createdAt: now,
        updatedAt: now,
      },
    ],
    verification: [],
  }
  const auth = betterAuth({
    baseURL: "http://localhost:3154",
    advanced: localSessionOptions("http://localhost:3154", { NODE_ENV: "development" }),
    secret: "wdc154-test-secret-only-not-a-real-secret-123456",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: false },
    disabledPaths: PASSWORD_DISABLED_PATHS,
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        assertLoginCodeRequest(ctx.path, ctx.body)
      }),
    },
    plugins: [
      createLoginCodePlugin({
        async send(email, code) {
          sent.push({ email, code })
        },
      }),
      admin({ defaultRole: "USER", adminRoles: ["ADMIN"] }),
    ],
    session: { expiresIn: 60 * 60 * 24 * 30 },
    rateLimit: { enabled: rateLimit },
    logger: { disabled: true },
  })
  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`http://localhost:3154/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3154",
          "x-forwarded-for": "192.0.2.154",
        },
        body: JSON.stringify(body),
      })
    )
  const send = (email = "test@example.com") =>
    post("/email-otp/send-verification-otp", { email, type: "sign-in" })
  const verify = (code = sent.at(-1)!.code, email = "test@example.com") =>
    post("/sign-in/email-otp", { email, otp: code })
  return { db, sent, post, send, verify }
}

test("En la vista integrada de localhost el acceso conserva una sesión aislada por sitio", async () => {
  const f = fixture()
  await f.send()
  const cookie = (await f.verify()).headers.get("set-cookie") ?? ""
  for (const attr of ["HttpOnly", "SameSite=None", "Secure", "Partitioned"])
    assert.ok(cookie.includes(attr), attr)
  const origin = "http://localhost:3154"
  assert.equal(localSessionOptions(origin, { NODE_ENV: "production" }), undefined)
  assert.equal(localSessionOptions(origin, { NODE_ENV: "development", RAILWAY_ENVIRONMENT_NAME: "pr-1" }), undefined)
  assert.equal(localSessionOptions("https://app.example.com", { NODE_ENV: "development" }), undefined)
})

test("OTP inicia sesión con el mismo usuario, dura 30 días y consume el código", async () => {
  const f = fixture()
  assert.equal((await f.send()).status, 200)
  const code = f.sent[0].code
  assert.match(code, /^\d{6}$/)
  assert.ok(!String(f.db.verification[0].value).includes(code))
  assert.ok(
    Math.abs(
      new Date(f.db.verification[0].expiresAt as Date).getTime() -
        Date.now() -
        600000
    ) < 2000
  )
  const response = await f.verify()
  assert.equal(response.status, 200)
  assert.equal((await response.json()).user.id, "existing-user")
  assert.match(response.headers.get("set-cookie") ?? "", /HttpOnly/i)
  assert.equal(f.db.user.length, 1)
  assert.equal(f.db.account[0].password, "old-hash")
  assert.ok(f.db.session.some((s) => s.id === "old-session"))
  const session = f.db.session.find((s) => s.id !== "old-session")!
  assert.ok(
    Math.abs(
      new Date(session.expiresAt as Date).getTime() - Date.now() - 30 * 86400000
    ) < 2000
  )
  assert.equal((await f.verify(code)).status, 400)
})

test("primer OTP de correo no verificado revoca acceso previo sin cambiar user.id", async () => {
  const f = fixture({ verified: false })
  await f.send()
  const response = await f.verify()
  assert.equal(response.status, 200)
  assert.equal((await response.json()).user.id, "existing-user")
  assert.equal(f.db.user[0].emailVerified, true)
  assert.ok(!f.db.session.some((s) => s.id === "old-session"))
  assert.ok(!f.db.account.some((a) => a.password === "old-hash"))
})

test("registro cerrado: respuesta uniforme sin enviar ni crear cuenta inexistente", async () => {
  const f = fixture()
  const existing = await f.send()
  const missing = await f.send("missing@example.com")
  assert.equal(missing.status, existing.status)
  assert.deepEqual(await missing.json(), await existing.json())
  assert.equal(f.sent.length, 1)
  assert.equal((await f.verify("123456", "missing@example.com")).status, 400)
  assert.equal(f.db.user.length, 1)
})

test("código erróneo agota tres intentos y ya no acepta el correcto", async () => {
  const f = fixture()
  await f.send()
  const wrong = f.sent[0].code === "000000" ? "111111" : "000000"
  for (let i = 0; i < 3; i++) assert.equal((await f.verify(wrong)).status, 400)
  assert.equal((await f.verify()).status, 400)
  assert.equal(f.db.session.length, 1)
})

test("código vencido no crea sesión y reenviar invalida el anterior", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() })
  const f = fixture()
  await f.send()
  f.db.verification[0].expiresAt = new Date(Date.now() - 1000)
  assert.equal((await f.verify()).status, 400)
  await f.send()
  const previous = f.sent.at(-1)!.code
  await f.send()
  assert.notEqual(f.sent.at(-1)!.code, previous)
  assert.equal((await f.verify(previous)).status, 400)
  assert.equal((await f.verify()).status, 200)
})

test("dos verificaciones simultáneas del mismo OTP crean solo una sesión", async () => {
  const f = fixture()
  await f.send()
  const responses = await Promise.all([f.verify(), f.verify()])
  assert.equal(responses.filter((r) => r.status === 200).length, 1)
  assert.equal(f.db.session.length, 2)
})

test("cuenta bloqueada no entra aunque posea el código", async () => {
  const f = fixture({ banned: true })
  await f.send()
  assert.equal((await f.verify()).status, 403)
  assert.equal(f.db.session.length, 1)
})

test("password, reset y usos ajenos al acceso quedan deshabilitados", async () => {
  const f = fixture()
  for (const path of PASSWORD_DISABLED_PATHS)
    assert.equal(
      (await f.post(path, { email: "test@example.com", password: "anything" }))
        .status,
      404,
      path
    )
  assert.equal(
    (
      await f.post("/email-otp/send-verification-otp", {
        email: "test@example.com",
        type: "forget-password",
      })
    ).status,
    400
  )
  assert.equal(f.sent.length, 0)
})

test("rate limit del servidor limita solicitudes aunque se omita el contador UI", async () => {
  const f = fixture({ rateLimit: true })
  for (let i = 0; i < 3; i++) assert.equal((await f.send()).status, 200)
  assert.equal((await f.send()).status, 429)
  assert.equal(f.sent.length, 3)
})

test("Solo el desarrollo local ofrece ingreso directo con la cuenta demo", () => {
  assert.deepEqual(localDemoLogin("localhost:3154", { NODE_ENV: "development" }), {
    email: "demo@lucaplan.cl", otp: "000000",
  })
  assert.equal(localDemoLogin("localhost:3154", { NODE_ENV: "production" }), null)
  assert.equal(localDemoLogin("localhost:3154", {}), null)
  for (const host of [null, "localhost.example.org", "192.168.1.50:3154", "app.example.org"])
    assert.equal(localDemoLogin(host, { NODE_ENV: "development" }), null)
  for (const RAILWAY_ENVIRONMENT_NAME of ["development", "production", "pr-17"]) {
    assert.equal(localDemoLogin("localhost:3154", { NODE_ENV: "development", RAILWAY_ENVIRONMENT_NAME, LUCA_DEMO: "true" }), null)
  }
})

test("código fijo 000000 en desarrollo local y en un entorno de PR de Railway; nunca en producción", async () => {
  assert.equal(devLoginCode({ NODE_ENV: "development" }), "000000")
  assert.equal(devLoginCode({ NODE_ENV: "production" }), null)
  assert.equal(devLoginCode({}), null)
  assert.equal(devLoginCode({ NODE_ENV: "Development" }), null)
  assert.equal(devLoginCode({ NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "lucaplan-app-pr-2" }), "000000")
  assert.equal(devLoginCode({ NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "pr-17" }), "000000")
  assert.equal(devLoginCode({ NODE_ENV: "development", RAILWAY_ENVIRONMENT_NAME: "production" }), null)
  assert.equal(devLoginCode({ NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "production" }), null)
  assert.equal(devLoginCode({ NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "lucaplan-app-pr" }), null)
})

const railwayDev = { NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "development" }

test("Railway development solo habilita el código fijo con LUCA_DEMO=true exacto", () => {
  for (const LUCA_DEMO of [undefined, "", "false", "1", "TRUE", "true "]) {
    assert.equal(devLoginCode({ ...railwayDev, LUCA_DEMO }), null, String(LUCA_DEMO))
  }
  assert.equal(devLoginCode({ ...railwayDev, LUCA_DEMO: "true" }), "000000")
})

test("LUCA_DEMO=true nunca habilita el código fijo en producción ni en nombres parecidos", () => {
  for (const RAILWAY_ENVIRONMENT_NAME of ["production", "Development", "development-2", "app-development", "development "]) {
    for (const NODE_ENV of ["production", "development"]) {
      assert.equal(devLoginCode({ NODE_ENV, RAILWAY_ENVIRONMENT_NAME, LUCA_DEMO: "true" }), null, RAILWAY_ENVIRONMENT_NAME)
    }
  }
})

test("los PR conservan el código fijo aunque LUCA_DEMO sea false", () => {
  assert.equal(devLoginCode({ NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "pr-17", LUCA_DEMO: "false" }), "000000")
})

const sesion = async (
  env: Record<string, string>,
  email = "demo@lucaplan.cl",
  demo: { id: string; role: string } | null = { id: "u", role: "USER" },
  beforeVerify?: (user: { role: string }) => void,
  host = "localhost:3171"
) => {
  const sent: string[] = []
  const now = new Date()
  const user = demo && { ...demo, name: "Demo", email: "demo@lucaplan.cl", emailVerified: true, createdAt: now, updatedAt: now }
  const auth = betterAuth({
    baseURL: "http://localhost:3171",
    secret: "wdc171-test-secret-only-not-a-real-secret-123456",
    database: memoryAdapter({
      user: [
        ...(user ? [user] : []),
        { id: "w", name: "Willy", email: "willy@example.com", emailVerified: true, createdAt: now, updatedAt: now },
      ],
      session: [], account: [], verification: [],
    }),
    emailAndPassword: { enabled: false },
    plugins: [
      createLoginCodePlugin({ async send(_e, code) { sent.push(code) } }, env),
      admin({ defaultRole: "USER", adminRoles: ["ADMIN"] }),
    ],
    rateLimit: { enabled: false },
    logger: { disabled: true },
  })
  const post = (path: string, body: unknown) =>
    auth.handler(new Request(`http://localhost:3171/api/auth${path}`, {
      method: "POST",
      headers: { host, "content-type": "application/json", origin: "http://localhost:3171" },
      body: JSON.stringify(body),
    }))
  await post("/email-otp/send-verification-otp", { email, type: "sign-in" })
  await new Promise((r) => setImmediate(r))
  if (user) beforeVerify?.(user)
  const res = await post("/sign-in/email-otp", { email, otp: "000000" })
  return { sent, ok: res.ok }
}

const development = { ...railwayDev, LUCA_DEMO: "true" }
const seeded = { id: "luca-development-demo", role: "USER" }

test("en Railway development el correo de PR recibe un código aleatorio y solo la demo entra sin correo", async (t) => {
  const original = process.env.SEED_PR_EMAIL
  t.after(() => {
    if (original === undefined) delete process.env.SEED_PR_EMAIL
    else process.env.SEED_PR_EMAIL = original
  })
  process.env.SEED_PR_EMAIL = "willy@example.com"
  const env = { ...development, SEED_PR_EMAIL: process.env.SEED_PR_EMAIL }
  const otra = await sesion(env, "willy@example.com")
  assert.equal(otra.sent.length, 1)
  assert.match(otra.sent[0], /^\d{6}$/)
  assert.equal(otra.ok, otra.sent[0] === "000000")
  assert.deepEqual(await sesion(env, "demo@lucaplan.cl", seeded), { sent: [], ok: true })
  assert.deepEqual(await sesion({ ...env, RAILWAY_ENVIRONMENT_NAME: "pr-17" }, "willy@example.com"), { sent: [], ok: true })
})

test("development reserva el correo incluso con registro abierto y rechaza otra identidad o una demo admin", async () => {
  for (const demo of [null, { id: "otra", role: "USER" }, { ...seeded, role: "ADMIN" }]) {
    const result = await sesion({ ...development, SIGNUP_OPEN: "true" }, "demo@lucaplan.cl", demo)
    assert.deepEqual(result, { sent: [], ok: false })
  }
})

test("development reserva el correo de la demo incluso con la demo apagada", async () => {
  const result = await sesion(railwayDev, "demo@lucaplan.cl", seeded)
  assert.deepEqual(result, { sent: [], ok: false })
})

test("development vuelve a revisar el rol al canjear un código ya emitido", async () => {
  const result = await sesion(development, "demo@lucaplan.cl", seeded, (user) => { user.role = "ADMIN" })
  assert.deepEqual(result, { sent: [], ok: false })
})

test("en desarrollo local solo la cuenta demo entra con 000000 sin correo; otra cuenta recibe su código aleatorio", async () => {
  assert.deepEqual(await sesion({ NODE_ENV: "development" }), { sent: [], ok: true })
  assert.deepEqual(await sesion({ NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "lucaplan-app-pr-2" }), { sent: [], ok: true })
  for (const [env, email] of [
    [{ NODE_ENV: "production" }, "demo@lucaplan.cl"],
    [{ NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "production" }, "demo@lucaplan.cl"],
    [{ NODE_ENV: "development" }, "willy@example.com"],
    [{ NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "lucaplan-app-pr-2" }, "willy@example.com"],
  ] as const) {
    const r = await sesion(env, email)
    assert.equal(r.sent.length, 1, `${env.NODE_ENV} ${email}`)
    assert.match(r.sent[0], /^\d{6}$/)
    assert.notEqual(r.sent[0], "000000")
    assert.equal(r.ok, false)
  }
})

test("El acceso fijo de desarrollo tampoco funciona al enviar el formulario desde otro host", async () => {
  const env = { NODE_ENV: "development" }
  const result = await sesion(env, undefined, undefined, undefined, "otra-maquina.test:3171")
  assert.equal(result.ok, false)
  assert.deepEqual(result.sent, [])
})

type CasoCookie = { iphone: boolean; localhost: boolean; desarrollo: boolean }

function restriccionesCookieLocal(caso: CasoCookie, cookie: string): string[] {
  const errores: string[] = []
  const simple = caso.iphone && caso.localhost && caso.desarrollo
  if (/; Secure/.test(cookie) === simple) errores.push(simple ? "el iPhone descarta la sesión local" : "la cookie pierde Secure")
  if (/; Partitioned/.test(cookie) === simple) errores.push(simple ? "el iPhone descarta la partición" : "la cookie pierde la partición")
  if (!cookie.includes(simple ? "SameSite=Lax" : "SameSite=None")) errores.push("SameSite no corresponde")
  if (!cookie.startsWith("s=abc; Path=/; HttpOnly")) errores.push("cambia el valor o pierde HttpOnly")
  return errores
}

const COOKIE_SEGURA = "s=abc; Path=/; HttpOnly; Secure; SameSite=None; Partitioned"

const cookieLocal = (agent: string, host: string, env: Parameters<typeof plainLocalCookies>[2]) =>
  plainLocalCookies(
    new Request("http://localhost:3154", { headers: { "user-agent": agent, host } }),
    new Response("{}", { headers: { "set-cookie": COOKIE_SEGURA } }),
    env
  ).headers.getSetCookie()[0]

test("Modelo · solo el iPhone en localhost de desarrollo recibe la cookie sin Secure", () => {
  const local = { iphone: true, localhost: true, desarrollo: true }
  if (!isDeepStrictEqual(restriccionesCookieLocal(local, "s=abc; Path=/; HttpOnly; SameSite=Lax"), [])) throw new Error("El modelo rechaza la cookie local del iPhone")
  if (!isDeepStrictEqual(restriccionesCookieLocal({ ...local, desarrollo: false }, "s=abc; Path=/; HttpOnly; SameSite=Lax; Partitioned"), ["la cookie pierde Secure", "SameSite no corresponde"])) throw new Error("El modelo acepta debilitar la cookie en producción")
})

test("El iPhone guarda la sesión local y ningún otro caso pierde la protección de la cookie", () => {
  const agentes = {
    iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    chrome: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  }
  const local = { iphone: true, localhost: true, desarrollo: true }
  assert.deepEqual(restriccionesCookieLocal(local, cookieLocal(agentes.iphone, "localhost:3154", { NODE_ENV: "development" })), [])
  const entornos = [
    { NODE_ENV: "development" },
    { NODE_ENV: "production" },
    { NODE_ENV: "development", RAILWAY_ENVIRONMENT_NAME: "pr-1" },
    { NODE_ENV: "development", RAILWAY_ENVIRONMENT_NAME: "development", LUCA_DEMO: "true" },
  ]
  for (const iphone of [true, false])
    for (const host of ["localhost:3154", "app.example.com", "localhost.example.com"])
      entornos.forEach((env, i) => {
        const caso = { iphone, localhost: host === "localhost:3154", desarrollo: i === 0 }
        const real = cookieLocal(iphone ? agentes.iphone : agentes.chrome, host, env)
        assert.deepEqual(restriccionesCookieLocal(caso, real), [], JSON.stringify({ caso, env, host }))
      })
})
