// Alta y baja de la suscripción Web Push del dispositivo actual.
// El alta responde con una notificación de bienvenida: es la prueba de extremo a extremo de que el
// circuito (permiso → service worker → VAPID → push service) funciona en ESE aparato.
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import {
  sendPushToDevice,
  subscribeToPush,
  unsubscribeFromPush,
} from "@/arch/v1/application/notification-use-cases/push-use-cases"
import { welcomeMessage } from "@/arch/v1/application/notification-use-cases/notification-rules"
import { isAllowedPushEndpoint } from "@/arch/v1/domain/notifications/push.domain"
import { pushDeps } from "@/arch/v1/infrastructure/database/prisma/push-deps"

type Body = {
  endpoint?: unknown
  keys?: { p256dh?: unknown; auth?: unknown }
}

async function register(req: Request, welcome: boolean) {
  const body = (await req.json().catch(() => null)) as Body | null
  const endpoint = body?.endpoint
  const p256dh = body?.keys?.p256dh
  const auth = body?.keys?.auth
  // Validación en el boundary: sin claves no hay suscripción, y el endpoint debe ser de un push
  // service conocido — es la URL a la que el servidor hará POST en cada envío (el caso de uso lo
  // revalida; aquí se corta antes de tocar la base).
  if (
    typeof endpoint !== "string" ||
    !isAllowedPushEndpoint(endpoint) ||
    typeof p256dh !== "string" ||
    typeof auth !== "string"
  ) {
    return Response.json(
      { error: "suscripción push inválida" },
      { status: 400 }
    )
  }

  return withUser(
    req,
    async (userId) => {
      const device = await subscribeToPush(pushDeps, userId, {
        endpoint,
        keys: { p256dh, auth },
      })
      if (!welcome) return { ok: true }
      // La bienvenida va SOLO a este dispositivo: los demás ya sabían que están activados y no
      // tienen por qué sonar. `sent` = si llegó (false ⇒ VAPID mal configurado o push service caído).
      const sent = await sendPushToDevice(pushDeps, device, welcomeMessage())
      return { ok: true, sent }
    },
    201
  )
}

export const POST = (req: Request) => register(req, true)

// Al entrar, el dispositivo ya suscrito pasa a la persona de la sesión. No suena: nadie lo activó
// recién.
export const PUT = (req: Request) => register(req, false)

export async function DELETE(req: Request) {
  const body = (await req.json().catch(() => null)) as Body | null
  const endpoint = body?.endpoint
  if (typeof endpoint !== "string") {
    return Response.json({ error: "endpoint requerido" }, { status: 400 })
  }
  return withUser(req, async (userId) => {
    await unsubscribeFromPush(pushDeps, userId, endpoint)
    return { ok: true }
  })
}
