import { withLock } from "@/arch/shared/mutex"
import { syncMailbox } from "@/arch/v1/application/finance-use-cases/email-connection-use-cases"
import {
  makeEmailConnectionDeps,
  emailMailboxRepository,
} from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"
import { handleGmailPush } from "@/arch/v1/infrastructure/http/gmail/gmail-push"

export async function POST(req: Request) {
  return handleGmailPush(req, {
    audience: process.env.GMAIL_WEBHOOK_URL?.trim() ?? "",
    account: process.env.GMAIL_PUSH_SERVICE_ACCOUNT?.trim() ?? "",
    subscription: process.env.GMAIL_PUBSUB_SUBSCRIPTION?.trim() ?? "",
    async sync(address) {
      const deps = makeEmailConnectionDeps()
      let failed = false
      for (const mailbox of await emailMailboxRepository.listGmailByAddress(
        address
      )) {
        if (mailbox.status === "reauth_required") continue
        try {
          await withLock(`email:${mailbox.userId}`, () =>
            syncMailbox(deps, mailbox.id)
          )
        } catch {
          failed = true
        }
      }
      if (failed) throw new Error("Quedaron buzones de Gmail sin sincronizar")
    },
  })
}
