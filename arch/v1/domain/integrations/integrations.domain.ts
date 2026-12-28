import type { IntegrationKey } from "../../../../lib/integration-settings-schemas.ts"

export const gmailRedirectUri = (env: Record<string, string | undefined>) =>
  env.GMAIL_REDIRECT_URI?.trim() ||
  `${(env.BETTER_AUTH_URL?.trim() || "http://localhost:3000").replace(/\/+$/, "")}/api/email-connection/callback`

export const isLocalInstall = (env: Record<string, string | undefined>) =>
  env.NODE_ENV === "development" && !env.RAILWAY_ENVIRONMENT_NAME

export type StoredIntegration = { key: IntegrationKey; value: string; updatedAt: Date }

export interface IntegrationSettingsRepository {
  list(): Promise<StoredIntegration[]>
  save(key: IntegrationKey, value: string): Promise<void>
  remove(key: IntegrationKey): Promise<void>
}

export interface IntegrationCipher {
  encrypt(plain: string): string
  decrypt(stored: string): string
}

export type ResolvedSetting = { value: string; updatedAt: Date } | null

export type IntegrationDeps = {
  settings: IntegrationSettingsRepository
  cipher: IntegrationCipher
  env: Record<string, string | undefined>
  cache: Map<"stored", Promise<Map<IntegrationKey, ResolvedSetting>>>
}

export class IntegrationFromEnvError extends Error {
  constructor(key: IntegrationKey) {
    super(`${key} viene de una variable de entorno del servidor; cámbiala ahí`)
    this.name = "IntegrationFromEnvError"
  }
}

export class IntegrationEncKeyMissingError extends Error {
  constructor() {
    super(
      "Define BANCOCHILE_ENC_KEY (32+ caracteres) en el entorno antes de guardar claves secretas: sin ella se pierden en el próximo deploy"
    )
    this.name = "IntegrationEncKeyMissingError"
  }
}
