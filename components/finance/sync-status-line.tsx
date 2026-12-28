"use client"

import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"

function ago(ms: number): string {
  const m = Math.floor(ms / 60000)
  if (m < 1) return "recién"
  if (m < 60) return `hace ${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `hace ${h} h`
  return `hace ${Math.floor(h / 24)} d`
}

// Línea "Actualizado hace X" para tarjetas de cuentas conectadas. Refresca el reloj
// cada 30s. Renderiza null hasta montar (evita mismatch de hidratación por usar la hora del cliente).
export function SyncStatusLine({ lastSyncedAt }: { lastSyncedAt: string }) {
  const [now, setNow] = useState<number | null>(null)

  useEffect(() => {
    const raf = requestAnimationFrame(() => setNow(Date.now())) // set inicial (tras montar)
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(id)
    }
  }, [])

  if (now === null) return null
  const last = new Date(lastSyncedAt).getTime()

  return (
    <div className="relative flex min-w-0 items-center gap-1.5 text-caption text-white">
      <RefreshCw className="size-3 shrink-0" />
      <span className="truncate">Actualizado {ago(now - last)}</span>
    </div>
  )
}
