import type { IntegrationDeps } from "../../../domain/integrations/integrations.domain.ts"
import { resolveIntegration } from "../../../application/integration-use-cases/resolve-integration-use-case.ts"

export type OpenAIConfig = { apiKey: string; model: string; baseUrl: string }

export async function openaiConfig(deps: IntegrationDeps): Promise<OpenAIConfig> {
  const apiKey = await resolveIntegration(deps, "OPENAI_API_KEY")
  if (!apiKey)
    throw new Error("Falta OPENAI_API_KEY (server-only). Configúrala en .env o en Ajustes")
  return {
    apiKey,
    model: (await resolveIntegration(deps, "OPENAI_MODEL")) ?? "gpt-4o-mini",
    baseUrl: (deps.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, ""),
  }
}

export const openaiConfigured = async (deps: IntegrationDeps): Promise<boolean> =>
  (await resolveIntegration(deps, "OPENAI_API_KEY")) !== null
