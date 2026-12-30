import {
  EmailConnectionNotFoundError,
  EmailSetupStateError,
} from "../../../domain/finance/email-connection.domain.ts"
import type {
  MailboxReadingStore,
  ReadingReason,
} from "../../../domain/finance/mailbox-reading.ts"
import type { Prisma } from "./generated/client.ts"
import { prisma } from "./client.ts"

const retryable = ["unavailable", "incomplete", "unmatched"]

export function makeMailboxReadingStore(
  db: Prisma.TransactionClient = prisma
): MailboxReadingStore {
  return {
    async change(userId, mailboxId, expected, updated) {
      const result = await db.emailMailbox.updateMany({
        where: { id: mailboxId, userId, ...expected },
        data: updated,
      })
      if (!result.count)
        throw new EmailSetupStateError(
          "La configuración cambió. Vuelve a abrir tus conexiones."
        )
    },
    async dismiss(userId, mailboxId, id) {
      const { count } = await db.emailNoticeRead.updateMany({
        where: { id, mailboxId, mailbox: { userId } },
        data: { dismissedAt: new Date() },
      })
      if (!count)
        throw new EmailConnectionNotFoundError(
          "No existe ese aviso en este correo."
        )
    },
    async pending(userId, mailboxId) {
      const where = { mailboxId, mailbox: { userId }, dismissedAt: null }
      const [pendingCount, rows] = await Promise.all([
        db.emailNoticeRead.count({ where }),
        db.emailNoticeRead.findMany({
          where,
          take: 5,
          orderBy: [{ receivedAt: "desc" }, { id: "asc" }],
          select: {
            id: true,
            reason: true,
            senderBank: true,
            targetBank: true,
            last4: true,
            amount: true,
            currency: true,
            date: true,
            receivedAt: true,
          },
        }),
      ])
      return {
        pendingCount,
        pending: rows.map((row) => ({
          ...row,
          reason: row.reason as ReadingReason,
          date: row.date?.toISOString().slice(0, 10) ?? null,
          receivedAt: row.receivedAt.toISOString(),
        })),
      }
    },
    async known(userId, mailboxId, keys, history) {
      if (!keys.length) return new Set()
      const existing = await db.emailNoticeRead.findMany({
        where: {
          mailboxId,
          mailbox: { userId },
          messageKey: { in: keys },
          OR: [
            ...(history ? [] : [{ dismissedAt: { not: null } }]),
            { reason: { notIn: retryable } },
          ],
        },
        select: { messageKey: true },
      })
      return new Set(existing.map((r) => r.messageKey))
    },
    async save(userId, mailboxId, records) {
      if (!records.length) return 0
      const owner = await db.emailMailbox.findFirst({
        where: { id: mailboxId, userId },
        select: { id: true },
      })
      if (!owner) throw new EmailConnectionNotFoundError()
      const previous = await db.emailNoticeRead.findMany({
        where: {
          mailboxId,
          messageKey: { in: records.map((r) => r.messageKey) },
          reason: { in: retryable },
        },
        select: { messageKey: true, reason: true, id: true, dismissedAt: true },
      })
      const byKey = new Map(records.map((r) => [r.messageKey, r]))
      for (const row of previous) {
        const data = byKey.get(row.messageKey)
        if (!data || data.reason === row.reason) continue
        await db.emailNoticeRead.updateMany({
          where: {
            id: row.id,
            mailboxId,
            reason: row.reason,
            dismissedAt: row.dismissedAt,
          },
          data: {
            targetBank: null,
            last4: null,
            amount: null,
            currency: null,
            date: null,
            ...data,
            dismissedAt:
              data.reason === "processed" ? new Date() : row.dismissedAt,
          },
        })
      }
      const pending = records.filter((r) => r.reason !== "processed")
      const completed = records.filter((r) => r.reason === "processed")
      if (completed.length)
        await db.emailNoticeRead.createMany({
          data: completed.map((r) => ({
            ...r,
            mailboxId,
            dismissedAt: new Date(),
          })),
          skipDuplicates: true,
        })
      if (!pending.length) return 0
      const created = await db.emailNoticeRead.createMany({
        data: pending.map((r) => ({ ...r, mailboxId })),
        skipDuplicates: true,
      })
      return created.count
    },
  }
}
