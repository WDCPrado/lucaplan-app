import { randomBytes, randomInt, timingSafeEqual } from "node:crypto"
import {
  setupVerifyInput,
  type IntegrationKey,
  type IntegrationsStatus,
  type SetupStatus,
} from "../../../../lib/integration-settings-schemas.ts"
import {
  SETUP_SESSION_MS,
  SetupDoneError,
  SetupRateLimitedError,
  SetupUnauthorizedError,
  type SetupDeps,
} from "../../domain/setup/setup.domain.ts"
import { isLocalInstall } from "../../domain/integrations/integrations.domain.ts"
import type { FirstAdminRepository } from "../../domain/user/user.domain.ts"
import { resolveIntegration } from "../integration-use-cases/resolve-integration-use-case.ts"
import { integrationsStatusOf } from "../integration-use-cases/get-integrations-use-case.ts"
import { applyIntegrationChanges } from "../integration-use-cases/update-integrations-use-case.ts"
import { assignFirstAdmin } from "../user-use-cases/assign-first-admin-use-case.ts"

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const REQUIRED: readonly IntegrationKey[] = ["RESEND_API_KEY", "RESEND_FROM"]


async function assertNotInstalled(deps: SetupDeps) {
  if (await deps.accounts.hasAccounts()) throw new SetupDoneError()
}

function newCode(deps: SetupDeps): string {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")
  deps.state.code = `${part()}-${part()}-${part()}`
  return deps.state.code
}

export async function ensureSetupCode(deps: SetupDeps): Promise<string | null> {
  if (await deps.accounts.hasAccounts()) return null
  if (!deps.state.code) console.log(`[setup] Código de instalación: ${newCode(deps)}`)
  return deps.state.code
}

export function isSetupVerified(deps: SetupDeps, token: string | null): boolean {
  if (!token) return false
  const expires = deps.state.sessions.get(token)
  return expires !== undefined && expires > deps.now().getTime()
}

export function mustGoToSetup(deps: SetupDeps, empty: boolean, token: string | null): boolean {
  return empty && !isSetupVerified(deps, token)
}

export async function getSetupStatus(deps: SetupDeps, token: string | null): Promise<SetupStatus> {
  await assertNotInstalled(deps)
  const verified = isSetupVerified(deps, token)
  const local = isLocalInstall(deps.env)
  const missingRequired: IntegrationKey[] = []
  if (!local)
    for (const key of REQUIRED)
      if ((await resolveIntegration(deps.integrations, key)) === null) missingRequired.push(key)
  return {
    needed: true,
    verified,
    local,
    missingRequired,
    integrations: verified ? await integrationsStatusOf(deps.integrations) : null,
  }
}

export async function verifySetupCode(deps: SetupDeps, input: unknown, ip: string): Promise<string> {
  await assertNotInstalled(deps)
  const code = setupVerifyInput.parse(input).code.replaceAll("-", "")
  const now = deps.now().getTime()
  if (deps.state.failures.full(ip, now)) throw new SetupRateLimitedError()
  const expected = Buffer.from((deps.state.code ?? "").replaceAll("-", ""))
  const given = Buffer.from(code)
  if (!deps.state.code || expected.length !== given.length || !timingSafeEqual(expected, given)) {
    deps.state.failures.take(ip, now)
    throw new SetupUnauthorizedError()
  }
  for (const [t, expires] of deps.state.sessions) if (expires <= now) deps.state.sessions.delete(t)
  const token = randomBytes(32).toString("base64url")
  deps.state.sessions.set(token, now + SETUP_SESSION_MS)
  return token
}

export async function updateSetupIntegrations(
  deps: SetupDeps,
  token: string | null,
  input: unknown
): Promise<IntegrationsStatus> {
  await assertNotInstalled(deps)
  if (!isSetupVerified(deps, token))
    throw new SetupUnauthorizedError("Falta verificar el código de instalación")
  return applyIntegrationChanges(deps.integrations, "setup", input)
}

export async function promoteFirstAccount(
  deps: SetupDeps,
  users: FirstAdminRepository,
  userId: string,
  token: string | null
): Promise<boolean> {
  if (!isSetupVerified(deps, token)) return false
  return assignFirstAdmin(users, userId)
}
