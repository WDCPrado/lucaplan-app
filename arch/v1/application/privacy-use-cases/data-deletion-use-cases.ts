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
  // El correo es un aviso: si falla, la solicitud ya quedó guardada y la fecha se ve en el Perfil.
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

// Pasada de la tarea programada. Una cuenta que falla no frena a las demás y se reintenta en la
// siguiente corrida, porque su solicitud sigue pendiente.
export async function runDueDeletions(deps: DataDeletionDeps, now = new Date()) {
  let deleted = 0
  let failed = 0
  for (const request of await deps.deletions.listDue(now)) {
    // Quedó sola administrando durante la espera: se informa como falla, sin tocar sus avisos.
    if (await deps.deletions.isLastAdmin(request.userId)) {
      failed++
      continue
    }
    let erased = false
    const mailboxes = await deps.mailboxes.listByUser(request.userId).catch(() => [])
    // Antes de borrar los permisos: después ya no hay con qué pedir la baja de los avisos.
    for (const mailbox of mailboxes)
      await deps.mail.deleteSubscription(mailbox.id).catch(() => {})
    try {
      erased = await deps.deletions.erase(request, now)
      if (erased) deleted++
    } catch {
      failed++
    }
    // La cuenta sigue viva y sus avisos ya se dieron de baja: que la renovación los active de nuevo.
    if (!erased)
      for (const mailbox of mailboxes)
        await deps.mailboxes.update(mailbox.id, { subscriptionExpiresAt: null }).catch(() => {})
  }
  return { deleted, failed }
}
