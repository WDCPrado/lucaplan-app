"use client"

import { useEffect } from "react"

export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return
    const sw = navigator.serviceWorker
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "navigate" || typeof event.data.url !== "string") return
      const url = new URL(event.data.url, window.location.origin)
      if (url.origin === window.location.origin) window.location.assign(url.href)
    }
    sw.addEventListener("message", onMessage)
    sw.startMessages()
    sw.register("/sw.js", { updateViaCache: "none" }).catch(() => {
    })
    return () => sw.removeEventListener("message", onMessage)
  }, [])
  return null
}
