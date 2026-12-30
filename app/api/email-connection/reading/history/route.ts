import { after } from "next/server"
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import {
  pollMailboxHistory,
  type HistoryJobs,
} from "@/arch/v1/application/finance-use-cases/mailbox-reading-use-cases"
import { makeEmailConnectionDeps } from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"
import { readingHistory } from "@/lib/mailbox-reading-schemas"

const jobs: HistoryJobs = new Map()

export async function POST(req: Request) {
  return withUser(req, async (userId) => {
    const input = readingHistory.parse(await req.json().catch(() => null))
    return pollMailboxHistory(
      makeEmailConnectionDeps(),
      userId,
      input,
      jobs,
      4_000,
      new Date(),
      (done) => after(() => done)
    )
  })
}
