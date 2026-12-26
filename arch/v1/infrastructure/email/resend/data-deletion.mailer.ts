import type { DataDeletionMailer } from "../../../domain/privacy/data-deletion.domain.ts"
import { resolveIntegration } from "../../../application/integration-use-cases/resolve-integration-use-case.ts"
import { integrationDeps } from "../../database/prisma/integration-deps.ts"
import { prisma } from "../../database/prisma/client.ts"

const longDate = new Intl.DateTimeFormat("es-CL", { dateStyle: "long", timeZone: "America/Santiago" })

export function deletionEmail(scheduledFor: Date) {
  const date = longDate.format(scheduledFor)
  return {
    subject: "Recibimos tu solicitud de borrar tus datos",
    text: `Recibimos tu solicitud. El ${date} borraremos tu cuenta de Luca Plan y todos sus datos. Hasta ese día puedes cancelarla en Perfil. Mientras tanto no leeremos tu correo. Si no la pediste, entra a Luca Plan y cancélala.`,
  }
}

export const dataDeletionMailer: DataDeletionMailer = {
  async requested(userId, scheduledFor) {
    const [user, key, from] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
      resolveIntegration(integrationDeps, "RESEND_API_KEY"),
      resolveIntegration(integrationDeps, "RESEND_FROM"),
    ])
    if (!user || !key) return
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: from?.trim() || "Luca Plan <no-reply@lucaplan.cl>",
        to: user.email,
        ...deletionEmail(scheduledFor),
      }),
    })
    if (!response.ok) throw new Error("No se pudo enviar el aviso de borrado.")
  },
}
