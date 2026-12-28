import type { IntegrationDeps } from "../integrations/integrations.domain.ts"
import { createRateWindow } from "../../../shared/rate-window.ts"

export const SETUP_COOKIE = "lucaplan_setup"
export const SETUP_SESSION_MS = 60 * 60 * 1000
export const SETUP_MAX_FAILURES = 5

export type SetupState = {
  code: string | null
  sessions: Map<string, number>
  failures: ReturnType<typeof createRateWindow>
}

export const createSetupState = (): SetupState => ({
  code: null,
  sessions: new Map(),
  failures: createRateWindow(SETUP_MAX_FAILURES, 60 * 60 * 1000),
})

export interface InstallationAccounts {
  hasAccounts(): Promise<boolean>
}

export type SetupDeps = {
  accounts: InstallationAccounts
  state: SetupState
  integrations: IntegrationDeps
  env: Record<string, string | undefined>
  now: () => Date
}

export function setupTokenFrom(headers: Headers | null | undefined): string | null {
  const cookie = headers?.get("cookie") ?? ""
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=")
    if (name === SETUP_COOKIE) return rest.join("=") || null
  }
  return null
}

export class SetupDoneError extends Error {
  constructor() {
    super("La instalación ya está hecha")
    this.name = "SetupDoneError"
  }
}

export class SetupUnauthorizedError extends Error {
  constructor(message = "El código de instalación no es correcto") {
    super(message)
    this.name = "SetupUnauthorizedError"
  }
}

export class SetupRateLimitedError extends Error {
  constructor() {
    super("Demasiados intentos. Espera una hora y vuelve a probar")
    this.name = "SetupRateLimitedError"
  }
}
