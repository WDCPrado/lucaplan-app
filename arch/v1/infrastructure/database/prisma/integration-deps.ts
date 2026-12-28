import type { IntegrationDeps } from "../../../domain/integrations/integrations.domain.ts"
import { integrationCipher } from "../../crypto/integration-cipher.ts"
import { integrationSettingsRepository } from "./integration-settings.infrastructure.ts"

const g = globalThis as unknown as { lucaplanIntegrationCache?: IntegrationDeps["cache"] }

export const integrationDeps: IntegrationDeps = {
  settings: integrationSettingsRepository,
  cipher: integrationCipher,
  env: process.env,
  cache: (g.lucaplanIntegrationCache ??= new Map()),
}
