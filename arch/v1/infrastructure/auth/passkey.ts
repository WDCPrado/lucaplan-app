import { passkey } from "@better-auth/passkey"
import type { BetterAuthPlugin } from "better-auth"
import { APIError, createAuthMiddleware } from "better-auth/api"


export const PASSKEY_NAME_MAX = 60

export const PASSKEY_DISABLED_PATHS = ["/passkey/update-passkey"]

export function createPasskeyPlugin(url?: string) {
  const plugin = passkey({
    rpName: "Luca Plan",
    ...(url ? { rpID: new URL(url).hostname, origin: new URL(url).origin } : {}),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  })
  const guard = {
    matcher: (ctx: { path?: string }) =>
      ctx.path === "/passkey/generate-register-options" ||
      ctx.path === "/passkey/verify-registration",
    handler: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/passkey/generate-register-options")
        return { context: { query: { ...ctx.query, name: "" } } }
      const name = (ctx.body as { name?: unknown } | undefined)?.name
      if (typeof name === "string" && name.trim().length > PASSKEY_NAME_MAX)
        throw new APIError("BAD_REQUEST", {
          message: `El nombre tiene más de ${PASSKEY_NAME_MAX} caracteres.`,
        })
    }),
  }
  const { hooks }: BetterAuthPlugin = plugin
  return {
    ...plugin,
    hooks: {
      ...hooks,
      before: [...(hooks?.before ?? []), guard],
    },
  }
}
