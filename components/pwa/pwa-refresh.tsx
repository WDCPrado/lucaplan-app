"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Loader } from "lucide-react"

export function PwaRefresh() {
  const router = useRouter()
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    if (!window.matchMedia("(display-mode: standalone)").matches) return

    const onVisibility = () => {
      if (document.visibilityState !== "visible") return
      setRefreshing(true)
      router.refresh()
      window.setTimeout(() => setRefreshing(false), 900)
    }

    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [router])

  if (!refreshing) return null

  return (
    <div
      aria-hidden
      className="pwa-safe-top pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center"
    >
      <div className="float mt-2 rounded-md p-2 shadow-float">
        <Loader className="size-5 animate-spin" />
      </div>
    </div>
  )
}
