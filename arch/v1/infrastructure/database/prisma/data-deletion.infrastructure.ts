import { LastAdminError } from "../../../domain/privacy/data-deletion.domain.ts"
import type {
  DataDeletionRepository,
  DataDeletionRequest,
} from "../../../domain/privacy/data-deletion.domain.ts"
import type { DataDeletionDeps } from "../../../application/privacy-use-cases/data-deletion-use-cases.ts"
import { makeEmailMailRouter } from "../../http/email/provider-registry.ts"
import { dataDeletionMailer } from "../../email/resend/data-deletion.mailer.ts"
import { prisma } from "./client.ts"
import type { Prisma } from "./generated/client.ts"
import { PENDING_DELETION } from "./data-deletion-pending.ts"
import { emailMailboxRepository } from "./email-connection.infrastructure.ts"
import { lockBank } from "./own-transfer.infrastructure.ts"

export const dataDeletionRepository: DataDeletionRepository = {
  findPending(userId) {
    return prisma.dataDeletionRequest.findFirst({ where: { userId, ...PENDING_DELETION } })
  },
  async request(userId, requestedAt, scheduledFor) {
    // Dos toques a la vez: el índice único parcial deja pasar uno y ambos leen la misma.
    await prisma.dataDeletionRequest.createMany({
      data: [{ userId, requestedAt, scheduledFor }],
      skipDuplicates: true,
    })
    return prisma.dataDeletionRequest.findFirstOrThrow({ where: { userId, ...PENDING_DELETION } })
  },
  async cancel(userId) {
    const [row] = await prisma.dataDeletionRequest.updateManyAndReturn({
      where: { userId, ...PENDING_DELETION },
      data: { cancelledAt: new Date() },
    })
    return row ?? null
  },
  listDue(now) {
    return prisma.dataDeletionRequest.findMany({
      where: { ...PENDING_DELETION, scheduledFor: { lte: now } },
      orderBy: { scheduledFor: "asc" },
    })
  },
  isLastAdmin: (userId) => isLastAdmin(prisma, userId),
  erase: (request, now) => eraseUser(request, now),
}

// Quien también pidió borrarse no cuenta como reemplazo.
async function isLastAdmin(db: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const [admins, leaving] = await Promise.all([
    db.user.findMany({ where: { role: "ADMIN", NOT: { banned: true } }, select: { id: true } }),
    db.dataDeletionRequest.findMany({ where: PENDING_DELETION, select: { userId: true } }),
  ])
  return (
    admins.some((a) => a.id === userId) &&
    !admins.some((a) => a.id !== userId && !leaving.some((l) => l.userId === a.id))
  )
}

// Los modelos financieros guardan `userId` sin relación con User, así que no caen en cascada: un
// modelo nuevo con `userId` se agrega aquí. scripts/verify-data-deletion.ts falla si falta alguno.
async function eraseUser({ id, userId }: DataDeletionRequest, now: Date): Promise<boolean> {
  return prisma.$transaction(
    async (db) => {
      await lockBank(db, userId)
      const claimed = await db.dataDeletionRequest.updateMany({
        where: { id, ...PENDING_DELETION, scheduledFor: { lte: now } },
        data: { completedAt: now },
      })
      if (!claimed.count) return false
      // Pudo quedar sola administrando durante la espera. De a un borrado por vez para no cruzarse.
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('data-deletion'))::text`
      if (await isLastAdmin(db, userId)) throw new LastAdminError()
      const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } })
      const where = { userId }
      await db.expenseReimbursement.deleteMany({ where }) // sus efectos bloquean borrar categorías
      await db.bank.deleteMany({ where }) // cuentas, tarjetas, saldos, movimientos, recurrentes y cuotas
      await db.category.deleteMany({ where }) // topes, correcciones e ingresos
      await db.monthlyBudget.deleteMany({ where })
      await db.bankReconciliation.deleteMany({ where })
      await db.emailMailbox.deleteMany({ where }) // permisos de lectura y vínculos
      await db.bankConnectionMethod.deleteMany({ where })
      await db.pushSubscription.deleteMany({ where })
      await db.pluginOperation.deleteMany({ where })
      await db.pluginGrantRevocation.deleteMany({ where })
      if (user)
        await db.verification.deleteMany({ where: { identifier: `sign-in-otp-${user.email}` } })
      await db.user.deleteMany({ where: { id: userId } }) // sesiones, passkeys, ajustes y accesos del plugin
      return true
    },
    { timeout: 120_000 }
  )
}

export const dataDeletionDeps: DataDeletionDeps = {
  deletions: dataDeletionRepository,
  mailer: dataDeletionMailer,
  mailboxes: emailMailboxRepository,
  mail: makeEmailMailRouter(),
}
