import {
  InvalidPushEndpointError,
  isAllowedPushEndpoint,
  type PushMessage,
  type PushSubscription,
  type PushSubscriptionRepository,
  type PushSender,
} from "../../domain/notifications/push.domain.ts"

export type PushDeps = {
  subscriptions: PushSubscriptionRepository
  sender: PushSender
}

export async function subscribeToPush(
  deps: PushDeps,
  userId: string,
  sub: { endpoint: string; keys: { p256dh: string; auth: string } }
): Promise<PushSubscription> {
  if (!isAllowedPushEndpoint(sub.endpoint)) throw new InvalidPushEndpointError()
  const device: PushSubscription = { userId, ...sub }
  await deps.subscriptions.save(device)
  return device
}

export async function sendPushToDevice(
  deps: PushDeps,
  device: PushSubscription,
  message: PushMessage
): Promise<boolean> {
  const result = await deps.sender
    .send(device, message)
    .catch(() => "failed" as const)
  return result === "sent"
}

export async function unsubscribeFromPush(
  deps: PushDeps,
  userId: string,
  endpoint: string
): Promise<void> {
  await deps.subscriptions.deleteByEndpoint(endpoint, userId)
}

export async function sendPushToUser(
  deps: PushDeps,
  userId: string,
  message: PushMessage
): Promise<number> {
  const subs = (await deps.subscriptions.listByUser(userId)).filter((s) =>
    isAllowedPushEndpoint(s.endpoint)
  )
  const results = await Promise.all(
    subs.map(async (sub: PushSubscription) => ({
      sub,
      result: await deps.sender.send(sub, message).catch(() => "failed" as const),
    }))
  )
  for (const { sub, result } of results) {
    if (result === "gone") await deps.subscriptions.deleteByEndpoint(sub.endpoint)
  }
  return results.filter((r) => r.result === "sent").length
}
