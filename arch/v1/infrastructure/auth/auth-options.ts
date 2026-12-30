import type { BetterAuthOptions } from "better-auth"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { admin, jwt } from "better-auth/plugins"
import { oauthProvider } from "@better-auth/oauth-provider"
import { createAuthMiddleware, APIError } from "better-auth/api"
import { getPluginConfig } from "./plugin-config.ts"
import { pluginIssuedAt, getPluginGrant } from "./plugin-request.ts"
import { PLUGIN_OAUTH_SCOPES } from "../../domain/plugin/plugin.domain.ts"
import { pluginConsentSchema } from "../../../../lib/schemas/plugin-auth.ts"
import { prisma } from "../database/prisma/client.ts"
import { categoryRepository } from "../database/prisma/finance.infrastructure.ts"
import { seedDefaultCategories } from "../../application/finance-use-cases/seed-default-categories-use-case.ts"
import { prDemoAccount } from "../../../../lib/pr-demo.ts"
import {
  assertLoginCodeRequest,
  createLoginCodePlugin,
  localSessionOptions,
  PASSWORD_DISABLED_PATHS,
} from "./login-code.ts"
import { createTokenLimit } from "./client-limits.ts"
import { createPasskeyPlugin, PASSKEY_DISABLED_PATHS } from "./passkey.ts"
import { createResendLoginCodeMailer } from "../email/resend/login-code.mailer.ts"
import { integrationDeps } from "../database/prisma/integration-deps.ts"
import { resolveIntegration } from "../../application/integration-use-cases/resolve-integration-use-case.ts"
import { isSetupVerified, promoteFirstAccount } from "../../application/setup-use-cases/setup-use-cases.ts"
import { setupTokenFrom } from "../../domain/setup/setup.domain.ts"
import { setupDeps } from "../database/prisma/setup-deps.ts"
import { firstAdminRepository } from "./user.repository.ts"

const canonical = (() => {
  try {
    return getPluginConfig()
  } catch {
    return undefined
  }
})()

const demoOrigin = prDemoAccount() && process.env.RAILWAY_PUBLIC_DOMAIN
  ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
  : undefined

const tokenLimit = createTokenLimit()

const pluginScopes = [...PLUGIN_OAUTH_SCOPES]

export const authOptions = {
  baseURL: demoOrigin ?? canonical?.issuer,
  advanced: localSessionOptions(canonical?.origin),
  rateLimit: tokenLimit.rateLimit,
  disabledPaths: [
    ...PASSWORD_DISABLED_PATHS,
    ...PASSKEY_DISABLED_PATHS,
    ...(process.env.RAILWAY_ENVIRONMENT_NAME === "development"
      ? ["/passkey/generate-register-options", "/passkey/verify-registration"]
      : []),
    "/token",
    "/oauth2/update-consent",
    "/oauth2/delete-consent",
    "/oauth2/introspect",
  ],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      assertLoginCodeRequest(ctx.path, ctx.body)
      if (!ctx.path.startsWith("/oauth2/")) return
      try {
        getPluginConfig()
      } catch {
        throw new APIError("SERVICE_UNAVAILABLE", {
          message: "El plugin no está configurado.",
        })
      }
      if (ctx.path === "/oauth2/userinfo") {
        const { getPluginActor } = await import("./plugin-auth.ts")
        try {
          await getPluginActor(ctx.headers ?? new Headers())
        } catch {
          throw new APIError("UNAUTHORIZED", {
            message: "Conexión no autorizada.",
          })
        }
      }
      if (ctx.path === "/oauth2/token") {
        const { preparePluginTokenGrant } =
          await import("./plugin-token-grant.ts")
        try {
          await preparePluginTokenGrant(
            ctx.headers ?? new Headers(),
            ctx.body ?? {}
          )
        } catch {
          throw new APIError("BAD_REQUEST", {
            error: "invalid_grant",
            error_description: "Conexión no autorizada.",
          })
        }
      }
      if (ctx.path === "/oauth2/revoke") {
        const { revokePluginCredential } = await import("./plugin-auth.ts")
        try {
          await revokePluginCredential(
            ctx.headers ?? new Headers(),
            ctx.body ?? {}
          )
        } catch {
          throw new APIError("UNAUTHORIZED", {
            message: "Cliente no autorizado.",
          })
        }
        return ctx.json(null)
      }
      if (
        ctx.path === "/oauth2/consent" &&
        !pluginConsentSchema.safeParse(ctx.body).success
      ) {
        throw new APIError("BAD_REQUEST", {
          message: "Solicitud de autorización inválida.",
        })
      }
    }),
  },
  appName: "Luca Plan",
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  trustedOrigins: demoOrigin ? [demoOrigin] : [],
  emailAndPassword: { enabled: false },
  plugins: [
    tokenLimit.plugin,
    createLoginCodePlugin(
      createResendLoginCodeMailer({
        credentials: async () => ({
          apiKey: await resolveIntegration(integrationDeps, "RESEND_API_KEY"),
          from: await resolveIntegration(integrationDeps, "RESEND_FROM"),
        }),
      }),
      process.env,
      {
        hasAccounts: () => setupDeps.accounts.hasAccounts(),
        isVerified: (headers) => isSetupVerified(setupDeps, setupTokenFrom(headers)),
      }
    ),
    admin({ defaultRole: "USER", adminRoles: ["ADMIN"] }),
    createPasskeyPlugin(demoOrigin ?? canonical?.origin),
    jwt({ jwt: { issuer: canonical?.issuer } }),
    oauthProvider({
      schema: {
        oauthResource: { modelName: "oAuthResource" },
        oauthClientResource: { modelName: "oAuthClientResource" },
        oauthClientAssertion: { modelName: "oAuthClientAssertion" },
        oauthClient: { modelName: "oAuthClient" },
        oauthAccessToken: { modelName: "oAuthAccessToken" },
        oauthRefreshToken: { modelName: "oAuthRefreshToken" },
        oauthConsent: { modelName: "oAuthConsent" },
      },
      loginPage: "/login",
      consentPage: "/plugin/consent",
      scopes: pluginScopes,
      resources: canonical
        ? [{ identifier: canonical.resource, allowedScopes: pluginScopes }]
        : [],
      enforcePerClientResources: false,
      grantTypes: ["authorization_code", "refresh_token"],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      allowPublicClientPrelogin: true,
      clientRegistrationDefaultScopes: pluginScopes,
      accessTokenExpiresIn: 600,
      storeTokens: "hashed",
      storeClientSecret: "hashed",
      generateRefreshToken: async () => {
        const { randomBytes } = await import("node:crypto")
        return `${getPluginGrant().epoch}_${randomBytes(32).toString("base64url")}`
      },
      customAccessTokenClaims: async ({ user, scopes }) => {
        getPluginConfig()
        const grant = getPluginGrant()
        if (!user || user.id !== grant.userId)
          throw new APIError("UNAUTHORIZED", {
            message: "Conexión no autorizada.",
          })
        const { assertPluginGrantActive } =
          await import("./plugin-token-grant.ts")
        await assertPluginGrantActive(grant, scopes)
        return { plugin_issued_at_ms: grant.epoch }
      },
    }),
  ],
  session: { expiresIn: 60 * 60 * 24 * 30 },
  databaseHooks: {
    verification: {
      create: {
        before: async (verification) => {
          let value
          try {
            value = JSON.parse(verification.value)
          } catch {
            return
          }
          if (value?.type !== "authorization_code") return
          return {
            data: {
              ...verification,
              value: JSON.stringify({
                ...value,
                plugin_grant_epoch_ms: pluginIssuedAt(),
              }),
            },
          }
        },
      },
    },
    user: {
      create: {
        after: async (user, ctx) => {
          try {
            const token = setupTokenFrom(ctx?.headers ?? null)
            if (await promoteFirstAccount(setupDeps, firstAdminRepository, user.id, token))
              console.info(`[first-admin] ${user.id} es la primera cuenta: queda ADMIN`)
          } catch (e) {
            console.error("[first-admin]", (e as Error).message)
          }
          try {
            await seedDefaultCategories(
              { categories: categoryRepository },
              user.id
            )
          } catch (e) {
            console.error("[seed-categories]", (e as Error).message)
          }
        },
      },
    },
  },
} satisfies BetterAuthOptions
