import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { getEmailConnectionView } from "@/arch/v1/application/finance-use-cases/email-connection-use-cases"
import {
  emailBankLinkRepository,
  emailSetupStore,
  emailMailboxRepository,
} from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"
import { emailProviders, webhookConfigured } from "@/arch/v1/infrastructure/http/email/provider-registry"

export async function GET(req: Request) {
  return withUser(req, async (userId) => {
    const view = await getEmailConnectionView(
      {
        mailboxes: emailMailboxRepository,
        links: emailBankLinkRepository,
        store: emailSetupStore,
        webhookConfigured,
      },
      userId
    )
    return { providers: await emailProviders(), ...view }
  })
}
