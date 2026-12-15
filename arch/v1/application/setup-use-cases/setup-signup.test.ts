// La primera cuenta de una instalación nueva (WDC-181): con la base vacía, pedir el código o
// registrarse exige la cookie de setup verificada, y solo esa cuenta queda ADMIN. Plugin real de
// better-auth con base en memoria; el hook de creación replica el que irá en auth.ts.
// Corre con: node --test arch/v1/application/setup-use-cases/setup-signup.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { betterAuth } from "better-auth"
import { memoryAdapter } from "better-auth/adapters/memory"
import { createLoginCodePlugin } from "../../infrastructure/auth/login-code.ts"
import { ensureSetupCode, verifySetupCode, promoteFirstAccount, isSetupVerified } from "./setup-use-cases.ts"
import { createSetupState, setupTokenFrom, SETUP_COOKIE, type SetupDeps } from "../../domain/setup/setup.domain.ts"
import type { FirstAdminRepository } from "../../domain/user/user.domain.ts"

process.env.BANCOCHILE_ENC_KEY = "wdc181-llave-maestra-de-prueba-0123456789abcdef"

type Env = Record<string, string | undefined>
const now = new Date()
const demo = () => ({ id: "demo", name: "Demo", email: "demo@lucaplan.cl", emailVerified: true, role: "USER", createdAt: now, updatedAt: now })

function fixture(env: Env, initialUsers: Record<string, unknown>[] = []) {
  const sent: { email: string; code: string }[] = []
  const db: Record<string, Record<string, unknown>[]> = { user: initialUsers, session: [], account: [], verification: [] }
  const setup: SetupDeps = {
    accounts: { async hasAccounts() { return db.user.length > 0 } },
    state: createSetupState(),
    integrations: {
      settings: { async list() { return [] }, async save() {}, async remove() {} },
      cipher: { encrypt: (v) => v, decrypt: (v) => v },
      env,
      cache: new Map(),
    },
    env,
    now: () => new Date(),
  }
  // Mismo UPDATE atómico que el adapter Prisma: solo si es la única cuenta.
  const users: FirstAdminRepository = {
    async promoteIfOnlyUser(id) {
      if (db.user.length !== 1 || db.user[0].id !== id) return false
      db.user[0].role = "ADMIN"
      return true
    },
  }
  const auth = betterAuth({
    baseURL: "http://localhost:3181",
    secret: "wdc181-test-secret-only-not-a-real-secret-123456",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: false },
    user: { additionalFields: { role: { type: "string", defaultValue: "USER", input: false } } },
    plugins: [
      createLoginCodePlugin({ async send(email, code) { sent.push({ email, code }) } }, env, {
        hasAccounts: () => setup.accounts.hasAccounts(),
        isVerified: (headers) => isSetupVerified(setup, setupTokenFrom(headers)),
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user, ctx) => {
            await promoteFirstAccount(setup, users, user.id, setupTokenFrom(ctx?.headers ?? null))
          },
        },
      },
    },
    rateLimit: { enabled: false },
    logger: { disabled: true },
  })
  const post = (path: string, body: unknown, cookie?: string) =>
    auth.handler(
      new Request(`http://localhost:3181/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3181",
          ...(cookie ? { cookie: `${SETUP_COOKIE}=${cookie}` } : {}),
        },
        body: JSON.stringify(body),
      })
    )
  const send = async (email: string, cookie?: string) => {
    const res = await post("/email-otp/send-verification-otp", { email, type: "sign-in" }, cookie)
    await new Promise((r) => setImmediate(r))
    return res
  }
  const verify = (email: string, otp: string, cookie?: string) => post("/sign-in/email-otp", { email, otp }, cookie)
  const setupCookie = async () => {
    const log = console.log
    console.log = () => {}
    try {
      const code = await ensureSetupCode(setup)
      return await verifySetupCode(setup, { code: code! }, "203.0.113.7")
    } finally {
      console.log = log
    }
  }
  return { db, sent, send, verify, setupCookie }
}

test("con la base vacía y sin la cookie de setup, un correo nuevo no recibe código ni se crea cuenta, también con SIGNUP_OPEN y en local", async () => {
  // Respuesta de referencia: registro cerrado en producción con una cuenta ya creada.
  const closed = fixture({ NODE_ENV: "production" }, [demo()])
  const reference = await (await closed.send("nueva@example.com")).json()

  for (const env of [
    { NODE_ENV: "production" },
    { NODE_ENV: "production", SIGNUP_OPEN: "true" },
    { NODE_ENV: "development" }, // local: el registro normal estaría abierto
  ] as Env[]) {
    const f = fixture(env)
    const res = await f.send("nueva@example.com")
    assert.equal(res.status, 200, JSON.stringify(env))
    assert.deepEqual(await res.json(), reference, JSON.stringify(env))
    assert.equal(f.sent.length, 0, JSON.stringify(env))
    // Borde: una cookie inventada tampoco abre la puerta.
    await f.send("nueva@example.com", "inventada")
    assert.equal(f.sent.length, 0)
    assert.equal((await f.verify("nueva@example.com", "123456")).status, 400)
    assert.equal(f.db.user.length, 0, JSON.stringify(env))
  }
  // Borde: en local, la demo con 000000 tampoco crea la primera cuenta sin cookie.
  const local = fixture({ NODE_ENV: "development" })
  await local.send("demo@lucaplan.cl")
  assert.equal((await local.verify("demo@lucaplan.cl", "000000")).status, 400)
  assert.equal(local.db.user.length, 0)
})

test("con la base vacía y la cookie de setup, la cuenta se crea y queda ADMIN; después el registro vuelve a la regla normal y las siguientes quedan USER", async () => {
  const f = fixture({ NODE_ENV: "production" }) // sin SIGNUP_OPEN
  const cookie = await f.setupCookie()
  assert.equal((await f.send("willy@example.com", cookie)).status, 200)
  assert.equal(f.sent.length, 1)
  assert.equal((await f.verify("willy@example.com", f.sent[0].code, cookie)).status, 200)
  assert.equal(f.db.user.length, 1)
  assert.equal(f.db.user[0].email, "willy@example.com")
  assert.equal(f.db.user[0].role, "ADMIN")

  // Ya hay una cuenta: la cookie no sirve más y el registro cerrado de producción manda.
  await f.send("otra@example.com", cookie)
  assert.equal(f.sent.length, 1, "con el registro cerrado no se envía código")
  assert.equal((await f.verify("otra@example.com", "123456", cookie)).status, 400)
  assert.equal(f.db.user.length, 1)

  // Con SIGNUP_OPEN=true, después de la primera cuenta, la siguiente entra pero queda USER.
  const open = fixture({ NODE_ENV: "production", SIGNUP_OPEN: "true" })
  const c2 = await open.setupCookie()
  await open.send("willy@example.com", c2)
  await open.verify("willy@example.com", open.sent[0].code, c2)
  await open.send("ana@example.com", c2)
  assert.equal((await open.verify("ana@example.com", open.sent[1].code, c2)).status, 200)
  const roles = Object.fromEntries(open.db.user.map((u) => [u.email, u.role]))
  assert.deepEqual(roles, { "willy@example.com": "ADMIN", "ana@example.com": "USER" })
})

// Tabla de decisión para solicitar y canjear el código (WDC-216).
const decisiones = {
  alta: { envios: 1, estado: 200, rolNuevo: "USER" },
  ingreso: { envios: 1, estado: 200, rolNuevo: null },
  rechazo: { envios: 0, estado: 400, rolNuevo: null },
  revocacion: { envios: 1, estado: 400, rolNuevo: null },
} as const

type Resultado = { envios: number; estado: number; rolNuevo: unknown }

function restriccionesRegistro(esperado: Resultado, real: Resultado) {
  const errores = []
  if (real.envios !== esperado.envios) errores.push("Cantidad incorrecta de códigos enviados")
  if (real.estado !== esperado.estado) errores.push("Resultado incorrecto al verificar el código")
  if (real.rolNuevo !== esperado.rolNuevo) errores.push("Alta o rol incorrecto")
  return errores
}

test("Modelo · la autorización para registrarse debe seguir vigente al verificar el código", () => {
  const alta = { envios: 1, estado: 200, rolNuevo: "USER" }
  if (!isDeepStrictEqual(restriccionesRegistro(decisiones.alta, alta), []))
    throw new Error("Un correo autorizado puede crear una cuenta USER")
  if (!isDeepStrictEqual(restriccionesRegistro(decisiones.revocacion, alta), [
    "Resultado incorrecto al verificar el código",
    "Alta o rol incorrecto",
  ]))
    throw new Error("Un código recibido antes de la revocación no permite crear una cuenta")
})

const lista = " otra@example.org, ,  AnA@EXAMPLE.COM  ,, ANA@example.COM , final@example.org, "

async function solicitar(f: ReturnType<typeof fixture>, email: string) {
  const res = await f.send(email)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { success: true })
  for (const envio of f.sent) assert.equal(envio.email, email.toLowerCase())
}

async function canjear(f: ReturnType<typeof fixture>, email: string) {
  const res = await f.verify(email, f.sent[0]?.code ?? "123456")
  const nuevas = f.db.user.filter((u) => u.id !== "demo")
  assert.ok(nuevas.length <= 1)
  if (nuevas.length) assert.equal(nuevas[0].email, email.toLowerCase())
  assert.equal(f.db.session.length, res.status === 200 ? 1 : 0)
  return { envios: f.sent.length, estado: res.status, rolNuevo: nuevas.length ? nuevas[0].role : null }
}

test("con el registro cerrado, una dirección completa de la lista recibe un solo código y se registra como USER", async () => {
  for (const email of ["aNA@example.com", "otra@example.org", "final@example.org"]) {
    const f = fixture({ NODE_ENV: "production", WHITELIST_REGISTER: lista }, [demo()])
    await solicitar(f, email)
    assert.equal(f.db.user.length, 1, "pedir el código todavía no crea la cuenta")
    assert.deepEqual(restriccionesRegistro(decisiones.alta, await canjear(f, email)), [], email)
  }
})

test("si se cierra el registro después del envío, una dirección de la lista aún puede verificar su código", async () => {
  const env = { NODE_ENV: "production", SIGNUP_OPEN: "true", WHITELIST_REGISTER: lista }
  const f = fixture(env, [demo()])
  await solicitar(f, "ana@example.com")
  assert.equal(f.sent.length, 1)
  env.SIGNUP_OPEN = "false"
  assert.deepEqual(restriccionesRegistro(decisiones.alta, await canjear(f, "ana@example.com")), [])
})

test("un correo parecido, un subdominio, un alias y un correo ajeno reciben la misma respuesta sin código ni alta", async () => {
  for (const email of [
    "na@example.com",
    "diana@example.com",
    "ana@example.com.cl",
    "ana@sub.example.com",
    "ana+plan@example.com",
    "fuera@example.net",
  ]) {
    const f = fixture({ NODE_ENV: "production", WHITELIST_REGISTER: lista }, [demo()])
    await solicitar(f, email)
    assert.deepEqual(restriccionesRegistro(decisiones.rechazo, await canjear(f, email)), [], email)
  }
})

test("quitar una dirección de la lista impide crear la cuenta con el código que ya recibió", async () => {
  const env = { NODE_ENV: "production", WHITELIST_REGISTER: "ana@example.com" }
  const f = fixture(env, [demo()])
  await solicitar(f, "ana@example.com")
  assert.equal(f.sent.length, 1, "antes de revocar debe llegar el código")
  env.WHITELIST_REGISTER = "otra@example.org"
  assert.deepEqual(restriccionesRegistro(decisiones.revocacion, await canjear(f, "ana@example.com")), [])
})

test("una cuenta existente puede entrar aunque su correo no esté en la lista", async () => {
  const f = fixture({ NODE_ENV: "production", WHITELIST_REGISTER: lista }, [demo()])
  await solicitar(f, demo().email)
  assert.deepEqual(restriccionesRegistro(decisiones.ingreso, await canjear(f, demo().email)), [])
  assert.equal(f.db.session[0].userId, "demo")
})

test("con la base vacía la lista no permite pedir ni verificar un código sin pasar por setup", async () => {
  const email = "ana@example.com"
  const f = fixture({ NODE_ENV: "production", WHITELIST_REGISTER: lista })
  await solicitar(f, email)
  assert.deepEqual(restriccionesRegistro(decisiones.rechazo, await canjear(f, email)), [])
  await f.send(email, await f.setupCookie())
  assert.equal(f.sent.length, 1)
  assert.equal((await f.verify(email, f.sent[0].code)).status, 400)
  assert.equal(f.db.user.length, 0)
})

test("SIGNUP_OPEN=true permite registrarse como USER también fuera de la lista", async () => {
  const f = fixture({ NODE_ENV: "production", SIGNUP_OPEN: "true", WHITELIST_REGISTER: lista }, [demo()])
  await solicitar(f, "fuera@example.net")
  assert.deepEqual(restriccionesRegistro(decisiones.alta, await canjear(f, "fuera@example.net")), [])
})

test("sin direcciones en la lista el registro permanece cerrado", async () => {
  for (const valor of ["", " , , "]) {
    const f = fixture({ NODE_ENV: "production", WHITELIST_REGISTER: valor }, [demo()])
    await solicitar(f, "ana@example.com")
    assert.deepEqual(restriccionesRegistro(decisiones.rechazo, await canjear(f, "ana@example.com")), [])
  }
})

test("la lista no cierra el registro local ni permite dar de alta la demo reservada de desarrollo", async () => {
  const local = fixture({ NODE_ENV: "development", WHITELIST_REGISTER: lista }, [demo()])
  await solicitar(local, "fuera@example.net")
  assert.deepEqual(restriccionesRegistro(decisiones.alta, await canjear(local, "fuera@example.net")), [])
  const dev = fixture({
    NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "development",
    WHITELIST_REGISTER: demo().email, LUCA_DEMO: "true",
  }, [{ ...demo(), email: "otra@example.com" }])
  await solicitar(dev, demo().email)
  assert.deepEqual(restriccionesRegistro(decisiones.rechazo, await canjear(dev, demo().email)), [])
  assert.equal((await dev.verify(demo().email, "000000")).status, 400)
})

test("un código erróneo, agotado o vencido no revela si el correo está autorizado", async () => {
  const email = "ana@example.com"
  const f = fixture({ NODE_ENV: "production", WHITELIST_REGISTER: lista }, [demo()])
  await solicitar(f, email)
  const incorrecto = f.sent[0].code === "111111" ? "222222" : "111111"
  const respuesta = async (correo: string, codigo: string) => {
    const res = await f.verify(correo, codigo)
    return { estado: res.status, error: await res.json() }
  }
  const esperado = await respuesta("fuera@example.com", incorrecto)
  assert.deepEqual(esperado, { estado: 400, error: { code: "INVALID_OTP", message: "Invalid OTP" } })
  for (let i = 0; i < 3; i++) assert.deepEqual(await respuesta(email, incorrecto), esperado)
  assert.deepEqual(await respuesta(email, f.sent[0].code), esperado)
  await solicitar(f, email)
  f.db.verification[0].expiresAt = new Date(0)
  assert.deepEqual(await respuesta(email, f.sent[1].code), esperado)
  assert.equal(f.db.session.length, 0)
  assert.equal(f.db.user.length, 1)
})

test("un correo mal escrito recibe el mismo rechazo figure o no en la lista", async () => {
  const f = fixture({ NODE_ENV: "production", WHITELIST_REGISTER: lista }, [demo()])
  for (const email of [" ana@example.com ", " fuera@example.com ", " demo@lucaplan.cl "]) {
    const respuesta = await f.send(email)
    const error = await respuesta.json()
    assert.deepEqual({ estado: respuesta.status, codigo: error.code }, { estado: 400, codigo: "INVALID_EMAIL" })
    assert.deepEqual(restriccionesRegistro(decisiones.rechazo, await canjear(f, email)), [])
  }
  assert.equal(f.db.verification.length, 0)
})
