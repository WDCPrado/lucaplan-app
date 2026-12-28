import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { getOnboardingStatusFor } from "@/arch/v1/infrastructure/database/prisma/onboarding-deps"

export async function GET(req: Request) {
  return withUser(req, (userId) => getOnboardingStatusFor(userId))
}
