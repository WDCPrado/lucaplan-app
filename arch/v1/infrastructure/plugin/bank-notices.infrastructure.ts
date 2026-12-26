// Composición y resguardo de la consulta de avisos: dependencias de solo lectura, una consulta a la
// vez por persona, tope por ventana y constancia sin datos financieros.
import { createHmac, randomUUID } from "node:crypto"
import type { PluginActor } from "../../domain/plugin/plugin.domain.ts"
import {
  BANK_NOTICE_MAX_READS,
  BANK_NOTICE_READ_WINDOW_MS,
} from "../../domain/plugin/bank-notice.domain.ts"
import type { BankNoticesDeps } from "../../application/plugin-use-cases/bank-notices.ts"
import { PluginRejection } from "../../application/plugin-use-cases/plugin-tools.ts"
import { LockBusyError, withLock } from "../../../shared/mutex.ts"
import { prisma } from "../database/prisma/client.ts"
import {
  emailBankLinkRepository,
  emailSetupStore,
} from "../database/prisma/email-connection.infrastructure.ts"
import { hasPendingDeletion } from "../database/prisma/data-deletion-pending.ts"
import { transactionRepository } from "../database/prisma/finance.infrastructure.ts"
import { makeEmailMailRouter } from "../http/email/provider-registry.ts"

const TOOL = "lucaplan_consultar_avisos_banco"

export const bankNoticesDeps = (): BankNoticesDeps => ({
  links: emailBankLinkRepository,
  mail: makeEmailMailRouter(),
  store: emailSetupStore,
  transactions: transactionRepository,
  isPaused: hasPendingDeletion,
  opaque: (input) =>
    createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "")
      .update(`bank-notice:${input}`)
      .digest("base64url")
      .slice(0, 22),
})

// La constancia usa el registro de operaciones del plugin: quién, qué conexión, cuándo y cuántos
// avisos salieron. Nunca fechas consultadas, montos, comercios ni cuentas.
// ponytail: el candado vive en el proceso; con dos réplicas el tope podría pasarse por una consulta.
export async function readBankNotices<T extends { items: unknown[] }>(
  { userId, clientId }: PluginActor,
  read: () => Promise<T>
): Promise<T> {
  try {
    return await withLock(`bank-notices:${userId}`, async () => {
      const recent = await prisma.pluginOperation.count({
        where: {
          userId, toolName: TOOL,
          createdAt: { gte: new Date(Date.now() - BANK_NOTICE_READ_WINDOW_MS) },
        },
      })
      if (recent >= BANK_NOTICE_MAX_READS)
        throw new PluginRejection("Demasiadas consultas de avisos seguidas. Espera unos minutos")
      const { id } = await prisma.pluginOperation.create({
        data: { userId, clientId, toolName: TOOL, operationId: `lectura:${randomUUID()}`, inputHash: "-", status: "pending" },
      })
      const finish = (status: "completed" | "failed", returned: number) =>
        prisma.pluginOperation.update({ where: { id }, data: { status, result: { returned }, finishedAt: new Date() } })
      try {
        const result = await read()
        await finish("completed", result.items.length)
        return result
      } catch (error) {
        await finish("failed", 0).catch(() => {})
        throw error
      }
    })
  } catch (error) {
    if (error instanceof LockBusyError)
      throw new PluginRejection("Ya hay una consulta de avisos en curso. Espera a que termine")
    throw error
  }
}
