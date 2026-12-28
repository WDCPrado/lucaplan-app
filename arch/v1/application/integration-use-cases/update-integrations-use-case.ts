import {
  INTEGRATION_KEYS,
  updateIntegrationsInput,
  type IntegrationKey,
  type IntegrationsStatus,
} from "../../../../lib/integration-settings-schemas.ts"
import type { Actor } from "../../domain/authorization/authorization.domain.ts"
import {
  IntegrationEncKeyMissingError,
  IntegrationFromEnvError,
  isLocalInstall,
  type IntegrationDeps,
} from "../../domain/integrations/integrations.domain.ts"
import { authorize } from "../auth-use-cases/authorize-use-case.ts"
import { envValue } from "./resolve-integration-use-case.ts"
import { integrationsStatusOf } from "./get-integrations-use-case.ts"

export async function updateIntegrations(
  deps: IntegrationDeps,
  actor: Actor | null,
  input: unknown
): Promise<IntegrationsStatus> {
  const { userId } = authorize(actor, "integrations", "update")
  return applyIntegrationChanges(deps, userId, input)
}

export async function applyIntegrationChanges(
  deps: IntegrationDeps,
  who: string,
  input: unknown
): Promise<IntegrationsStatus> {
  const changes = Object.entries(updateIntegrationsInput.parse(input).values) as [
    IntegrationKey,
    string | null,
  ][]
  for (const [key] of changes) if (envValue(deps, key)) throw new IntegrationFromEnvError(key)
  const local = isLocalInstall(deps.env)
  if (
    !local &&
    (deps.env.BANCOCHILE_ENC_KEY?.length ?? 0) < 32 &&
    changes.some(([key, value]) => value !== null && INTEGRATION_KEYS[key].secret)
  )
    throw new IntegrationEncKeyMissingError()
  try {
    for (const [key, value] of changes) {
      if (value === null) await deps.settings.remove(key)
      else await deps.settings.save(key, INTEGRATION_KEYS[key].secret ? deps.cipher.encrypt(value) : value)
      console.info(`[integrations] ${key} ${value === null ? "borrada" : "actualizada"} por ${who}`)
    }
  } finally {
    deps.cache.clear()
  }
  return integrationsStatusOf(deps)
}
