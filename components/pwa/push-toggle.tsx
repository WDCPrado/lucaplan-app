"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"

import {
  DENIED_MESSAGE,
  UNSUPPORTED_MESSAGE,
  disablePush,
  enablePush,
  isPushEnabled,
} from "@/lib/push"
import { haptic } from "@/lib/haptics"
import { Switch } from "@/components/ui/switch"

export function PushToggle({
  vapidPublicKey,
  className,
  describedBy,
}: {
  vapidPublicKey: string
  className?: string
  describedBy?: string
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    isPushEnabled().then(setEnabled).catch(() => setEnabled(false))
  }, [])

  async function toggle() {
    setPending(true)
    try {
      if (enabled) {
        if (await disablePush()) setEnabled(false)
        else toast.error("No se pudo desactivar. Inténtalo de nuevo.")
        return
      }
      const result = await enablePush(vapidPublicKey)
      if (result === "unsupported") toast.error(UNSUPPORTED_MESSAGE)
      else if (result === "denied") toast.error(DENIED_MESSAGE)
      else if (result === "error")
        toast.error("No se pudo activar. Inténtalo de nuevo.")
      else {
        setEnabled(true)
        haptic("light")
      }
    } catch {
      toast.error("No se pudo cambiar. Inténtalo de nuevo.")
    } finally {
      setPending(false)
    }
  }

  return (
    <div className={className}>
      <label htmlFor="settings-push" className="flex-1 text-body">
        Avisos en este dispositivo
      </label>
      <Switch
        id="settings-push"
        checked={pending ? !enabled : !!enabled}
        disabled={pending || enabled === null}
        aria-busy={pending || enabled === null || undefined}
        aria-describedby={describedBy}
        onCheckedChange={toggle}
      />
    </div>
  )
}
