import { createSetupState, type SetupDeps, type SetupState } from "../../../domain/setup/setup.domain.ts"
import { prisma } from "./client.ts"
import { integrationDeps } from "./integration-deps.ts"

export async function isInstallationEmpty(): Promise<boolean> {
  return (await prisma.user.findFirst({ select: { id: true } })) === null
}

const g = globalThis as unknown as { lucaplanSetupState?: SetupState }

export const setupDeps: SetupDeps = {
  accounts: { hasAccounts: async () => !(await isInstallationEmpty()) },
  state: (g.lucaplanSetupState ??= createSetupState()),
  integrations: integrationDeps,
  env: process.env,
  now: () => new Date(),
}
