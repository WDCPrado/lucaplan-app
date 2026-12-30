import { withLock } from "@/arch/shared/mutex"
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { changeMailboxReading } from "@/arch/v1/application/finance-use-cases/mailbox-reading-use-cases"
import { makeEmailConnectionDeps } from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"
import { readingChange } from "@/lib/mailbox-reading-schemas"

export async function PATCH(req: Request) {
  return withUser(req, async (userId) => {
    const input = readingChange.parse(await req.json().catch(() => null))
    return withLock(`email:${userId}`, () =>
      changeMailboxReading(makeEmailConnectionDeps(), userId, input)
    )
  })
}
