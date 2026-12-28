
export type PushSubscription = {
  userId: string
  endpoint: string
  keys: { p256dh: string; auth: string }
}

const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
]

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== "https:") return false
  return PUSH_SERVICE_HOSTS.some(
    (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
  )
}

export class InvalidPushEndpointError extends Error {
  constructor() {
    super("El endpoint no pertenece a un servicio de notificaciones conocido")
    this.name = "InvalidPushEndpointError"
  }
}

export type PushMessage = {
  title: string
  body: string
  url?: string
  tag?: string
}

export type PushSendResult = "sent" | "gone" | "failed"

export interface PushSubscriptionRepository {
  save(sub: PushSubscription): Promise<void>
  deleteByEndpoint(endpoint: string, userId?: string): Promise<void>
  listByUser(userId: string): Promise<PushSubscription[]>
}

export interface PushSender {
  send(sub: PushSubscription, message: PushMessage): Promise<PushSendResult>
}
