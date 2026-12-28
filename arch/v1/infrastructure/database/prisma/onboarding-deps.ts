import {
  onboardingRepository,
  onboardingRepositoryIn,
  categoriesIn,
  categoryUsageIn,
} from "./onboarding.infrastructure.ts"
import { prisma } from "./client.ts"
import { integrationDeps } from "./integration-deps.ts"
import { ConcurrentCategorySaveError } from "../../../domain/onboarding/onboarding.domain.ts"
import { openaiConfigured } from "../../http/ai/openai-config.ts"
import { openaiCategoryProposer } from "../../http/ai/openai-category-proposer.provider.ts"
import { getOnboardingStatus } from "../../../application/onboarding-use-cases/get-onboarding-status-use-case.ts"
import { applyOnboardingCategories } from "../../../application/onboarding-use-cases/apply-onboarding-categories-use-case.ts"

export const onboardingDeps = { onboarding: onboardingRepository, integrations: integrationDeps }

export const proposeDeps = async () => ({
  proposer: (await openaiConfigured(integrationDeps)) ? openaiCategoryProposer : null,
  onboarding: onboardingRepository,
})

export const getOnboardingStatusFor = (userId: string) =>
  getOnboardingStatus(onboardingDeps, userId)

export async function applyOnboardingCategoriesFor(userId: string, input: unknown) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        (db) =>
          applyOnboardingCategories(
            { categories: categoriesIn(db), usage: categoryUsageIn(db), onboarding: onboardingRepositoryIn(db) },
            userId,
            input
          ),
        { isolationLevel: "Serializable" }
      )
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === "P2002") throw new ConcurrentCategorySaveError()
      if (attempt >= 4 || code !== "P2034") throw error
    }
  }
}
