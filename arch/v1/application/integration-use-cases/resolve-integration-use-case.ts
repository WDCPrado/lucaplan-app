import {
  INTEGRATION_KEYS,
  type IntegrationKey,
} from "../../../../lib/integration-settings-schemas.ts"
import type {
  IntegrationDeps,
  ResolvedSetting,
} from "../../domain/integrations/integrations.domain.ts"

export function envValue(deps: IntegrationDeps, key: IntegrationKey): string | null {
  const value = deps.env[key]?.trim()
  return value ? value : null
}

export async function storedIntegration(
  deps: IntegrationDeps,
  key: IntegrationKey
): Promise<ResolvedSetting> {
  let loading = deps.cache.get("stored")
  if (!loading) {
    const p = loadStored(deps)
    loading = p
    deps.cache.set("stored", p)
    p.catch(() => {
      if (deps.cache.get("stored") === p) deps.cache.delete("stored")
    })
  }
  return (await loading).get(key) ?? null
}

async function loadStored(deps: IntegrationDeps) {
  const rows = new Map((await deps.settings.list()).map((r) => [r.key, r]))
  const resolved = new Map<IntegrationKey, ResolvedSetting>()
  for (const k of Object.keys(INTEGRATION_KEYS) as IntegrationKey[]) {
    const row = rows.get(k)
    let value: ResolvedSetting = null
    if (row) {
      try {
        value = {
          value: INTEGRATION_KEYS[k].secret ? deps.cipher.decrypt(row.value) : row.value,
          updatedAt: row.updatedAt,
        }
      } catch {
        console.warn(`[integrations] ${k} guardada en Ajustes no se pudo descifrar (¿cambió BANCOCHILE_ENC_KEY?); queda sin configurar`)
      }
    }
    resolved.set(k, value)
  }
  return resolved
}

export async function resolveIntegration(
  deps: IntegrationDeps,
  key: IntegrationKey
): Promise<string | null> {
  return envValue(deps, key) ?? (await storedIntegration(deps, key))?.value ?? null
}

export async function isGmailConfigured(deps: IntegrationDeps): Promise<boolean> {
  return (
    (await resolveIntegration(deps, "GMAIL_CLIENT_ID")) !== null &&
    (await resolveIntegration(deps, "GMAIL_CLIENT_SECRET")) !== null
  )
}
