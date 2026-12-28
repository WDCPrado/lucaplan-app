import type { OnboardingStatus } from "../../../../lib/onboarding-schemas.ts"
import {
  OnboardingCompletedError,
  type OnboardingRepository,
} from "../../domain/onboarding/onboarding.domain.ts"
import type { IntegrationDeps } from "../../domain/integrations/integrations.domain.ts"
import { isGmailConfigured, resolveIntegration } from "../integration-use-cases/resolve-integration-use-case.ts"

export type OnboardingDeps = {
  onboarding: OnboardingRepository
  integrations: IntegrationDeps
}

export async function getOnboardingStatus(
  deps: OnboardingDeps,
  userId: string
): Promise<OnboardingStatus> {
  const has = async (key: Parameters<typeof resolveIntegration>[1]) =>
    (await resolveIntegration(deps.integrations, key)) !== null
  return {
    completed: (await deps.onboarding.completedAt(userId)) !== null,
    aiAvailable: await has("OPENAI_API_KEY"),
    outlookAvailable: (await has("OUTLOOK_CLIENT_ID")) && (await has("OUTLOOK_CLIENT_SECRET")),
    gmailAvailable: await isGmailConfigured(deps.integrations),
  }
}

export async function assertOnboardingOpen(
  deps: { onboarding?: Pick<OnboardingRepository, "completedAt"> },
  userId?: string
): Promise<void> {
  if (deps.onboarding && userId && (await deps.onboarding.completedAt(userId)) !== null)
    throw new OnboardingCompletedError()
}
