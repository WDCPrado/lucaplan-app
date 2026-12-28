import { z } from "zod"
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
  isSignupEmailListed,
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

export function plainLocalCookies(request: Request, response: Response, env: DemoEnv = process.env) {
  const agent = request.headers.get("user-agent") ?? ""
  const webkit = /AppleWebKit/.test(agent) && !/Chrome\//.test(agent)
  const cookies = response.headers.getSetCookie()
  if (!webkit || cookies.length === 0 || !localDemoLogin(request.headers.get("host"), env))
    return response
  const headers = new Headers(response.headers)
  headers.delete("set-cookie")
  for (const cookie of cookies)
    headers.append(
      "set-cookie",
      cookie.replace(/;\s*(Secure|Partitioned)(?=;|$)/gi, "").replace(/SameSite=None/i, "SameSite=Lax")
    )
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export function isSignupOpen(
  env: { NODE_ENV?: string; SIGNUP_OPEN?: string; RAILWAY_ENVIRONMENT_NAME?: string } = process.env
) {
  return (
    env.SIGNUP_OPEN === "true" ||
    (env.NODE_ENV === "development" && !env.RAILWAY_ENVIRONMENT_NAME)
  )
}

const CODES_PER_HOUR = 5

export type FirstAccountGate = {
  hasAccounts(): Promise<boolean>
  isVerified(headers: Headers): boolean | Promise<boolean>
}

export function createLoginCodePlugin(
  mailer: LoginCodeMailer,
  env: DemoEnv & {
    SIGNUP_OPEN?: string
    WHITELIST_REGISTER?: string
    SEED_PR_EMAIL?: string
  } = process.env,
  setup?: FirstAccountGate
) {
  const fixed = devLoginCode(env)
  const demo = prDemoAccount(env)
  const demoEmail = (demo?.email ?? DEMO_EMAIL).toLowerCase()
  const isFixed = (email: string) => fixed !== null && email === demoEmail
  const perRecipient = createRateWindow(CODES_PER_HOUR, 60 * 60 * 1000)
  const plugin = emailOTP({
    generateOTP: ({ email }) => (isFixed(email) ? fixed! : undefined),
    disableSignUp: false,
    otpLength: 6,
    expiresIn: LOGIN_CODE_MINUTES * 60,
    allowedAttempts: 3,
    storeOTP: "hashed",
    resendStrategy: "rotate",
    rateLimit: { window: 60, max: 3 },
    sendVerificationOTP: async ({ email, otp, type }) => {
      if (type !== "sign-in" || isFixed(email)) return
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
      await ctx.context.adapter.deleteMany({
        model: "verification",
        where: [{ field: "identifier", value: `sign-in-otp-${email}` }],
      })
    }),
  }
  const signUpAllowed = async (email: string, headers: Headers) => {
    if (setup && !(await setup.hasAccounts())) return setup.isVerified(headers)
    return isSignupOpen(env) || isSignupEmailListed(email, env.WHITELIST_REGISTER)
  }
  const emailFormat = z.email()
  const invalidOtp = { message: "Invalid OTP", code: "INVALID_OTP" }
  const gateSignUp = {
    matcher: (ctx: { path?: string }) =>
      ctx.path === "/email-otp/send-verification-otp" || ctx.path === "/sign-in/email-otp",
    handler: createAuthMiddleware(async (ctx) => {
      const raw = (ctx.body as { email?: unknown } | undefined)?.email
      const email = typeof raw === "string" ? raw.toLowerCase() : ""
      if (!emailFormat.safeParse(email).success)
        throw new APIError("BAD_REQUEST", { message: "Invalid email", code: "INVALID_EMAIL" })
      const reserved = env.RAILWAY_ENVIRONMENT_NAME === "development" && email === demoEmail
      if (!env.RAILWAY_ENVIRONMENT_NAME && isFixed(email)) {
        const host = ctx.headers?.get("host") ?? (ctx.request ? new URL(ctx.request.url).host : null)
        if (!localDemoLogin(host, env)) {
          if (ctx.path === "/sign-in/email-otp")
            throw new APIError("BAD_REQUEST", invalidOtp)
          return ctx.json({ success: true })
        }
      }
      const account = await ctx.context.internalAdapter.findUserByEmail(email)
      if (reserved) {
        if (demo && isDevelopmentDemoUser(account?.user)) return
      } else if (account || (await signUpAllowed(email, ctx.headers ?? new Headers()))) return
      if (ctx.path === "/sign-in/email-otp")
        throw new APIError("BAD_REQUEST", invalidOtp)
      return ctx.json({ success: true })
    }),
  }
  const hideOtpState = {
    matcher: (ctx: { path?: string }) => ctx.path === "/sign-in/email-otp",
    handler: createAuthMiddleware(async (ctx) => {
      const error = ctx.context.returned
      if (
        error instanceof APIError &&
        (error.body?.code === "TOO_MANY_ATTEMPTS" || error.body?.code === "OTP_EXPIRED")
      ) {
        return Response.json(invalidOtp, { status: 400 })
      }
    }),
  }
  return {
    ...plugin,
    hooks: {
      ...plugin.hooks,
      before: [gateSignUp, limitPerRecipient],
      after: [...(plugin.hooks?.after ?? []), hideOtpState],
    },
  }
}
