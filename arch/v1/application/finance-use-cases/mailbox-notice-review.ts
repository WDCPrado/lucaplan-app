import type { NoticeReview } from "../../../../lib/mailbox-reading-schemas.ts"
import type { EmailConnectionDeps } from "./email-connection-use-cases.ts"
import type { NoticeReviewDetails } from "../../domain/finance/notice-review.ts"

export async function reviewMailboxNotice(
  deps: EmailConnectionDeps,
  userId: string,
  input: NoticeReview
): Promise<NoticeReviewDetails | { ok: true }> {
  throw new Error("Pendiente de implementar")
}
