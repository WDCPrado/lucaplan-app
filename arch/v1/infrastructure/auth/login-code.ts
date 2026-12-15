import { emailOTP } from "better-auth/plugins"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { createRateWindow } from "../../../shared/rate-window.ts"
import {
  DEMO_EMAIL,
  demoEnvironment,
  isDevelopmentDemoUser,
  prDemoAccount,
  type DemoEnv,
} from "../../../../lib/pr-demo.ts"
import {
  LOGIN_CODE_MINUTES,
  type LoginCodeMailer,
} from "../../domain/login-code.ts"

export const PASSWORD_DISABLED_PATHS = [
  "/sign-in/email",
  "/sign-up/email",
  "/change-password",
  "/set-password",
  "/request-password-reset",
  "/reset-password",
  "/forget-password",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
]

export function assertLoginCodeRequest(path: string, body: unknown) {
  if (
    path === "/email-otp/send-verification-otp" &&
    (body as { type?: unknown } | undefined)?.type !== "sign-in"
  ) {
    throw new APIError("BAD_REQUEST", {
      message: "Solicitud de acceso inválida.",
    })
  }
}

/**
 * Código fijo `000000` para la cuenta demo, sin depender del correo, en entornos de prueba: en local
 * (`NODE_ENV === "development"` exacto y ningún entorno de Railway; `next start` solo pone
 * `production` si NODE_ENV viene vacío) y en Railway (PR o development con demo habilitada), que
 * solo tiene datos sembrados. Nunca en producción. Cualquier otra cuenta recibe su código aleatorio
 * por correo. `null` = código aleatorio y por correo, como siempre.
 */
export function devLoginCode(
  env: DemoEnv = process.env
): string | null {
  const local = env.NODE_ENV === "development" && !env.RAILWAY_ENVIRONMENT_NAME
  return local || demoEnvironment(env) ? "000000" : null
}

export function localDemoLogin(host: string | null, env: DemoEnv = process.env) {
  if (env.RAILWAY_ENVIRONMENT_NAME || !/^localhost(?::\d+)?$/i.test(host ?? ""))
    return null
  const otp = devLoginCode(env)
  return otp ? { email: DEMO_EMAIL, otp } : null
}

// La vista integrada de desarrollo tiene un sitio superior distinto a localhost.
export function localSessionOptions(origin: string | undefined, env: DemoEnv = process.env) {
  if (!origin || !localDemoLogin(new URL(origin).host, env))
    return undefined
  return {
    cookies: {
      session_token: {
        attributes: { sameSite: "none", secure: true, partitioned: true, httpOnly: true },
      },
    },
  } as const
}

/**
 * Registro abierto: un correo nuevo entra con el mismo código y su cuenta se crea al verificarlo.
 * Solo con `SIGNUP_OPEN=true` exacto, o siempre en `NODE_ENV=development`. Cerrado, un correo
 * nuevo recibe la misma respuesta que uno existente, sin código ni cuenta.
 */
export function isSignupOpen(
  env: { NODE_ENV?: string; SIGNUP_OPEN?: string; RAILWAY_ENVIRONMENT_NAME?: string } = process.env
) {
  return (
    env.SIGNUP_OPEN === "true" ||
    (env.NODE_ENV === "development" && !env.RAILWAY_ENVIRONMENT_NAME)
  )
}

// Códigos por destinatario: el rate limit de better-auth es por IP, así que alguien podría llenar
// el buzón de otra persona desde varias IPs. El tope se mira ANTES de que better-auth genere y
// guarde el código (rota el anterior): pasado el tope se responde como un envío exitoso sin rotar
// nada, así el último código que recibió la persona sigue sirviendo.
const CODES_PER_HOUR = 5

// Puerta de la primera cuenta (/setup): con la base vacía, solo entra quien trae la cookie del
// asistente verificada, aunque el registro esté abierto o sea local.
export type FirstAccountGate = {
  hasAccounts(): Promise<boolean>
  isVerified(headers: Headers): boolean | Promise<boolean>
}

export function createLoginCodePlugin(
  mailer: LoginCodeMailer,
  env: Parameters<typeof devLoginCode>[0] & { SIGNUP_OPEN?: string; SEED_PR_EMAIL?: string } = process.env,
  setup?: FirstAccountGate
) {
  const fixed = devLoginCode(env)
  // El email llega en minúsculas (better-auth lo normaliza antes de llamar a `generateOTP`).
  const demo = prDemoAccount(env)
  const demoEmail = (demo?.email ?? DEMO_EMAIL).toLowerCase()
  const isFixed = (email: string) => fixed !== null && email === demoEmail
  const perRecipient = createRateWindow(CODES_PER_HOUR, 60 * 60 * 1000)
  const plugin = emailOTP({
    // `undefined` hace que better-auth use su generador aleatorio (`generateOTP(...) || default`).
    generateOTP: ({ email }) => (isFixed(email) ? fixed! : undefined),
    // Con `setup`, el registro se decide por petición en `gateSignUp` (abajo): better-auth solo
    // admite un valor fijo.
    disableSignUp: setup ? false : !isSignupOpen(env),
    otpLength: 6,
    expiresIn: LOGIN_CODE_MINUTES * 60,
    allowedAttempts: 3,
    storeOTP: "hashed",
    resendStrategy: "rotate",
    rateLimit: { window: 60, max: 3 },
    sendVerificationOTP: async ({ email, otp, type }) => {
      if (type !== "sign-in" || isFixed(email)) return
      // Servidor Node persistente: enviar fuera de la respuesta evita revelar cuentas por latencia.
      // La respuesta es igual si el correo no existe. Solo se registra un fallo genérico.
      void mailer.send(email, otp).catch(() => {
        console.error("[login-code] No se pudo enviar el correo de acceso.")
      })
    },
  })
  const limitPerRecipient = {
    matcher: (ctx: { path?: string }) => ctx.path === "/email-otp/send-verification-otp",
    handler: createAuthMiddleware(async (ctx) => {
      const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? "").toLowerCase()
      if (!email) return
      if (!isFixed(email) && !perRecipient.take(email)) return ctx.json({ success: true })
      // Better Auth ordena por createdAt. Dos envíos en el mismo milisegundo empatan.
      // Invalidar los anteriores solo después de aceptar el reenvío.
      await ctx.context.adapter.deleteMany({
        model: "verification",
        where: [{ field: "identifier", value: `sign-in-otp-${email}` }],
      })
    }),
  }
  // ¿Puede nacer una cuenta en esta petición? Base vacía: solo con la cookie del asistente.
  // Con cuentas: la regla de siempre (SIGNUP_OPEN o local).
  const signUpAllowed = async (headers: Headers) =>
    (await setup!.hasAccounts()) ? isSignupOpen(env) : await setup!.isVerified(headers)
  // Correo sin cuenta y registro cerrado: la misma respuesta que da better-auth con
  // `disableSignUp` (éxito sin código al pedirlo, código inválido al usarlo), sin revelar nada.
  const gateSignUp = {
    matcher: (ctx: { path?: string }) =>
      ctx.path === "/email-otp/send-verification-otp" || ctx.path === "/sign-in/email-otp",
    handler: createAuthMiddleware(async (ctx) => {
      const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? "").toLowerCase()
      const reserved = env.RAILWAY_ENVIRONMENT_NAME === "development" && email === demoEmail
      if (!env.RAILWAY_ENVIRONMENT_NAME && isFixed(email)) {
        const host = ctx.headers?.get("host") ?? (ctx.request ? new URL(ctx.request.url).host : null)
        if (!localDemoLogin(host, env)) {
          if (ctx.path === "/sign-in/email-otp")
            throw new APIError("BAD_REQUEST", { message: "Invalid OTP", code: "INVALID_OTP" })
          return ctx.json({ success: true })
        }
      }
      if (!email || (!reserved && !setup)) return
      const account = await ctx.context.internalAdapter.findUserByEmail(email)
      // Se comprueba también al canjear el código, por si cambió la cuenta o su rol.
      if (reserved) {
        if (demo && isDevelopmentDemoUser(account?.user)) return
      } else if (account || (await signUpAllowed(ctx.headers ?? new Headers()))) return
      if (ctx.path === "/sign-in/email-otp")
        throw new APIError("BAD_REQUEST", { message: "Invalid OTP", code: "INVALID_OTP" })
      return ctx.json({ success: true })
    }),
  }
  return {
    ...plugin,
    // emailOTP solo trae hooks `after`; el `before` es nuestro.
    hooks: { ...plugin.hooks, before: [gateSignUp, limitPerRecipient] },
  }
}
