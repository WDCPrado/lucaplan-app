"use client"


function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/")
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  )
}

export async function isPushEnabled(): Promise<boolean> {
  if (!pushSupported()) return false
  const reg = await navigator.serviceWorker.ready
  return Boolean(await reg.pushManager.getSubscription())
}

export function permissionUndecided(): boolean {
  return pushSupported() && Notification.permission === "default"
}

export type EnableResult = "ok" | "unsupported" | "denied" | "error"

export async function enablePush(vapidPublicKey: string): Promise<EnableResult> {
  if (!pushSupported()) return "unsupported"
  try {
    const reg = await navigator.serviceWorker.ready
    if ((await Notification.requestPermission()) !== "granted") return "denied"
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    })
    const res = await fetch("/api/push", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(sub.toJSON()),
    })
    if (!res.ok) {
      await sub.unsubscribe().catch(() => {})
      return "error"
    }
    return "ok"
  } catch {
    return "error"
  }
}

async function currentSubscription() {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

export async function claimPush(): Promise<void> {
  const sub = await currentSubscription().catch(() => null)
  if (!sub) return
  await fetch("/api/push", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(sub.toJSON()),
  }).catch(() => {})
}

export async function releasePush(): Promise<void> {
  const sub = await currentSubscription().catch(() => null)
  if (!sub) return
  await fetch("/api/push", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint }),
    signal: AbortSignal.timeout(5_000),
  }).catch(() => {})
}

export async function disablePush(): Promise<boolean> {
  if (!pushSupported()) return false
  try {
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    if (sub) {
      await fetch("/api/push", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      })
      await sub.unsubscribe()
    }
    return true
  } catch {
    return false
  }
}

export const UNSUPPORTED_MESSAGE =
  "Este navegador no permite notificaciones. En iPhone o iPad: Compartir → Añadir a pantalla de inicio, y abre la app desde ahí."
export const DENIED_MESSAGE =
  "Permiso denegado. Actívalo en los ajustes de notificaciones del navegador."
