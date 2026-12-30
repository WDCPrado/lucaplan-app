import { createHmac, randomUUID } from "node:crypto"
import type { PluginActor } from "../../domain/plugin/plugin.domain.ts"
import {
  BANK_NOTICE_MAX_READS,
  BANK_NOTICE_READ_WINDOW_MS,
} from "../../domain/plugin/bank-notice.domain.ts"
import type { BankNoticesDeps } from "../../application/plugin-use-cases/bank-notices.ts"
import { listNoticeEvidence } from "../../application/plugin-use-cases/notice-evidence.ts"
import {
  listPendingNotices,
  managePendingNotice,
} from "../../application/plugin-use-cases/pending-notices.ts"
import type { EmailConnectionDeps } from "../../application/finance-use-cases/email-connection-use-cases.ts"
import { PluginRejection } from "../../application/plugin-use-cases/plugin-tools.ts"
import { LockBusyError, withLock } from "../../../shared/mutex.ts"
import { prisma } from "../database/prisma/client.ts"
import {
  emailBankLinkRepository,
  emailSetupStore,
  makeEmailConnectionDeps,
} from "../database/prisma/email-connection.infrastructure.ts"
import { assertPluginActorAuthorized } from "../auth/plugin-auth.ts"
import { hasPendingDeletion } from "../database/prisma/data-deletion-pending.ts"
import { transactionRepository } from "../database/prisma/finance.infrastructure.ts"
import { makeEmailMailRouter } from "../http/email/provider-registry.ts"

const TOOL = "lucaplan_consultar_avisos_banco"
const EVIDENCE = "lucaplan_leer_evidencia_avisos"
const REVIEW = "lucaplan_revisar_aviso"
const RETRY = "lucaplan_reintentar_aviso_luna"

function reviewDeps(actor: PluginActor): EmailConnectionDeps {
  return {
    ...makeEmailConnectionDeps(),
    async isPaused(userId) {
      await assertPluginActorAuthorized(actor)
      return userId !== actor.userId || hasPendingDeletion(userId)
    },
  }
}

export function readAssistantEvidence(
  actor: PluginActor,
  page: Parameters<typeof listNoticeEvidence>[2]
) {
  return readBankNotices(
    actor,
    () => listNoticeEvidence(reviewDeps(actor), actor.userId, page),
    EVIDENCE
  )
}

export function listAssistantNotices(
  actor: PluginActor,
  page: Parameters<typeof listPendingNotices>[2]
) {
  return listPendingNotices(reviewDeps(actor), actor.userId, page)
}

export async function manageAssistantNotice(
  actor: PluginActor,
  input: Parameters<typeof managePendingNotice>[2]
) {
  const action = () =>
    withLock(`email:${actor.userId}`, () =>
      managePendingNotice(reviewDeps(actor), actor.userId, input)
    )
  if (input.action === "inspect" || input.action === "retry")
    return readBankNotices(
      actor,
      action,
      input.action === "retry" ? RETRY : REVIEW
    )
  try {
    return await action()
  } catch (error) {
    if (error instanceof LockBusyError)
      throw new PluginRejection(
        "Hay una revisión de correo en curso. Vuelve a intentarlo cuando termine."
      )
    throw error
  }
}

export const bankNoticesDeps = (actor: PluginActor): BankNoticesDeps => ({
  assertAuthorized: () => assertPluginActorAuthorized(actor),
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

export async function readBankNotices<T extends object>(
  { userId, clientId }: PluginActor,
  read: () => Promise<T>,
  toolName: typeof TOOL | typeof EVIDENCE | typeof REVIEW | typeof RETRY = TOOL
): Promise<T> {
  try {
    return await withLock(`bank-notices:${userId}`, async () => {
      const recent = await prisma.pluginOperation.count({
        where: {
          userId,
          toolName: { in: [TOOL, EVIDENCE, REVIEW, RETRY] },
          inputHash: "-",
          createdAt: { gte: new Date(Date.now() - BANK_NOTICE_READ_WINDOW_MS) },
        },
      })
      if (recent >= BANK_NOTICE_MAX_READS)
        throw new PluginRejection(
          "Demasiadas consultas de avisos seguidas. Espera unos minutos"
        )
      const { id } = await prisma.pluginOperation.create({
        data: {
          userId,
          clientId,
          toolName,
          operationId: `lectura:${randomUUID()}`,
          inputHash: "-",
          status: "pending",
        },
      })
      const finish = (status: "completed" | "failed", returned: number) =>
        prisma.pluginOperation.update({
          where: { id },
          data: { status, result: { returned }, finishedAt: new Date() },
        })
      try {
        const result = await read()
        await finish(
          "completed",
          "items" in result && Array.isArray(result.items)
            ? result.items.length
            : 1
        )
        return result
      } catch (error) {
        await finish("failed", 0).catch(() => {})
        throw error
      }
    })
  } catch (error) {
    if (error instanceof LockBusyError)
      throw new PluginRejection(
        "Ya hay una consulta de avisos en curso. Espera a que termine"
      )
    throw error
  }
}
