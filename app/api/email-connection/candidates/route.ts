// Escaneo del mes actual para descubrir candidatos de cuentas/tarjetas de UN banco vinculado. NO
// persiste entidades ni movimientos: el resultado alimenta la revisión del usuario antes de
// confirmar. Refrescar la página simplemente reescanea (no hay modelo de borradores).
import { z } from "zod"
import { checkAccountConflict } from "@/arch/v1/application/finance-use-cases/email-source"
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { scanEmailCandidates } from "@/arch/v1/application/finance-use-cases/email-connection-use-cases"
import { makeEmailConnectionDeps } from "@/arch/v1/infrastructure/database/prisma/email-connection.infrastructure"

// Cloudflare corta a los 125 s y un Gmail con muchos avisos tarda más: pasado este plazo se responde
// `pending` y la pantalla vuelve a consultar, uniéndose al mismo escaneo.
const WAIT_MS = 50_000

export async function GET(req: Request) {
  const linkId = new URL(req.url).searchParams.get("link") ?? ""
  return withUser(req, (userId) =>
    Promise.race([
      scanEmailCandidates(makeEmailConnectionDeps(), userId, linkId),
      new Promise((resolve) => setTimeout(resolve, WAIT_MS, { pending: true })),
    ])
  )
}

export async function POST(req: Request) {
  return withUser(req, async (userId) => {
    const { linkId, ref } = z
      .object({
        linkId: z.string().min(1).max(128),
        ref: z.string().regex(/^\d{5,34}$/),
      })
      .parse(await req.json().catch(() => null))
    return checkAccountConflict(makeEmailConnectionDeps(), userId, linkId, ref)
  })
}
