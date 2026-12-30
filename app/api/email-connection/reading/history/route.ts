import { withLock } from "@/arch/shared/mutex"
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { readMailboxHistory } from "@/arch/v1/application/finance-use-cases/mailbox-reading-use-cases"
import { makeEmailConnectionDeps } from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"
import { readingHistory } from "@/lib/mailbox-reading-schemas"

export async function POST(req: Request) {
  return withUser(req, async (userId) => {
    const input = readingHistory.parse(await req.json().catch(() => null))
    return withLock(`email:${userId}`, () =>
      readMailboxHistory(makeEmailConnectionDeps(), userId, input)
    )
  })
}
