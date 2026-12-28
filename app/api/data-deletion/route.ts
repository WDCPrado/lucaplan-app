import { after } from "next/server"
import { withLock } from "@/arch/shared/mutex"
import {
  cancelDataDeletion,
  requestDataDeletion,
} from "@/arch/v1/application/privacy-use-cases/data-deletion-use-cases"
import { syncUserMailboxes } from "@/arch/v1/application/finance-use-cases/email-connection-use-cases"
import { dataDeletionDeps } from "@/arch/v1/infrastructure/database/prisma/data-deletion.infrastructure"
import { makeEmailConnectionDeps } from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"
import { withUser } from "@/arch/v1/presentation/finance/finance-http"

export async function POST(req: Request) {
  return withUser(req, async (userId) => {
    const mailer = {
      requested: async (id: string, date: Date) =>
        after(() => dataDeletionDeps.mailer.requested(id, date).catch(() => {})),
    }
    const { scheduledFor } = await requestDataDeletion({ ...dataDeletionDeps, mailer }, userId)
    return { scheduledFor }
  })
}

export async function DELETE(req: Request) {
  return withUser(req, async (userId) => {
    const { requestedAt } = await cancelDataDeletion(dataDeletionDeps, userId)
    after(() =>
      withLock(`email:${userId}`, () =>
        syncUserMailboxes(makeEmailConnectionDeps(), userId, { reprocessSince: requestedAt })
      ).catch(() => {})
    )
    return { ok: true }
  })
}
