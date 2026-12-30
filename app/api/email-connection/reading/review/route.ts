import { withLock } from "@/arch/shared/mutex"
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { reviewMailboxNotice } from "@/arch/v1/application/finance-use-cases/mailbox-notice-review"
import { makeEmailConnectionDeps } from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"
import { noticeReview } from "@/lib/mailbox-reading-schemas"

export async function POST(req: Request) {
  return withUser(req, async (userId) => {
    const input = noticeReview.parse(await req.json().catch(() => null))
    return withLock(`email:${userId}`, () =>
      reviewMailboxNotice(makeEmailConnectionDeps(), userId, input)
    )
  })
}
