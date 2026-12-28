import {
  DataDeletionError,
  deletionDate,
  LastAdminError,
  type DataDeletionMailer,
  type DataDeletionRepository,
  type DataDeletionRequest,
} from "../../domain/privacy/data-deletion.domain.ts"
import type {
  BankMailProvider,
  EmailMailboxRepository,
} from "../../domain/finance/email-connection.domain.ts"

export type DataDeletionDeps = {
  deletions: DataDeletionRepository
  mailer: DataDeletionMailer
  mailboxes: Pick<EmailMailboxRepository, "listByUser" | "update">
  mail: Pick<BankMailProvider, "deleteSubscription">
}

export async function requestDataDeletion(
  deps: Pick<DataDeletionDeps, "deletions" | "mailer">,
  userId: string,
  now = new Date()
): Promise<DataDeletionRequest> {
  const pending = await deps.deletions.findPending(userId)
  if (pending) return pending
  if (await deps.deletions.isLastAdmin(userId)) throw new LastAdminError()
  const request = await deps.deletions.request(userId, now, deletionDate(now))
  await deps.mailer.requested(userId, request.scheduledFor).catch(() => {})
  return request
}

export async function cancelDataDeletion(
  deps: Pick<DataDeletionDeps, "deletions">,
  userId: string
): Promise<DataDeletionRequest> {
  const cancelled = await deps.deletions.cancel(userId)
  if (!cancelled)
    throw new DataDeletionError("No hay una solicitud de borrado pendiente.")
  return cancelled
}

export async function runDueDeletions(deps: DataDeletionDeps, now = new Date()) {
  let deleted = 0
  let failed = 0
  for (const request of await deps.deletions.listDue(now)) {
    if (await deps.deletions.isLastAdmin(request.userId)) {
      failed++
      continue
    }
    let erased = false
    const mailboxes = await deps.mailboxes.listByUser(request.userId).catch(() => [])
    for (const mailbox of mailboxes)
      await deps.mail.deleteSubscription(mailbox.id).catch(() => {})
    try {
      erased = await deps.deletions.erase(request, now)
      if (erased) deleted++
    } catch {
      failed++
    }
    if (!erased)
      for (const mailbox of mailboxes)
        await deps.mailboxes.update(mailbox.id, { subscriptionExpiresAt: null }).catch(() => {})
  }
  return { deleted, failed }
}
