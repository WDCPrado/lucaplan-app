import { z } from "zod"
import { withLock } from "@/arch/shared/mutex"
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { changeEmailSource } from "@/arch/v1/application/finance-use-cases/email-source"
import { syncMailbox } from "@/arch/v1/application/finance-use-cases/email-connection-use-cases"
import {
  emailSourceStore,
  makeEmailConnectionDeps,
} from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"

const sourceChange = z.object({
  linkId: z.string().min(1).max(128),
  fromMailboxId: z.uuid(),
  toMailboxId: z.uuid(),
})

export async function PATCH(req: Request) {
  return withUser(req, async (userId) => {
    const change = sourceChange.parse(await req.json().catch(() => null))
    return withLock(`email:${userId}`, async () => {
      const deps = makeEmailConnectionDeps()
      await changeEmailSource(
        { ...deps, sources: emailSourceStore },
        userId,
        change
      )
      // Un aviso detectado en el otro correo puede haber quedado detrás de su cursor.
      // El cambio ya se confirmó, aunque falle la descarga.
      try {
        await syncMailbox(deps, change.toMailboxId)
        return { ok: true, synced: true }
      } catch {
        return { ok: true, synced: false }
      }
    })
  })
}
