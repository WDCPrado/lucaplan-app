// «Entendido» en el aviso de cambio de la política: lo cierra en la cuenta de la sesión.
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { dismissPolicyNotice } from "@/arch/v1/application/user-use-cases/policy-notice-use-cases"
import { userSettingsDeps } from "@/arch/v1/infrastructure/database/prisma/user-settings.infrastructure"

export async function POST(req: Request) {
  return withUser(req, async (userId) => {
    await dismissPolicyNotice(userSettingsDeps, userId)
    return { ok: true }
  })
}
