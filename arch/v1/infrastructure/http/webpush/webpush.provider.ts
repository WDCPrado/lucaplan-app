import webpush from "web-push"
import type {
  PushMessage,
  PushSender,
  PushSendResult,
  PushSubscription,
} from "../../../domain/notifications/push.domain.ts"

const TTL_SECONDS = 6 * 60 * 60

const subject = process.env.VAPID_SUBJECT ?? "mailto:soporte@lucaplan.app"
const publicKey = process.env.VAPID_PUBLIC_KEY ?? ""
const privateKey = process.env.VAPID_PRIVATE_KEY ?? ""

export function webpushConfigured(): boolean {
  return publicKey.length > 0 && privateKey.length > 0
}

if (webpushConfigured()) webpush.setVapidDetails(subject, publicKey, privateKey)

export const webpushSender: PushSender = {
  async send(
    sub: PushSubscription,
    message: PushMessage
  ): Promise<PushSendResult> {
    if (!webpushConfigured()) return "failed"
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: sub.keys },
        JSON.stringify(message),
        { TTL: TTL_SECONDS, urgency: "normal" }
      )
      return "sent"
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) return "gone"
      console.error("[push] envío fallido:", status ?? (e as Error).name)
      return "failed"
    }
  },
}
