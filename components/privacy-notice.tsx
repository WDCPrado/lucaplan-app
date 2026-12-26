"use client"

import Link from "next/link"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"

// Aviso de cambio de la política de privacidad. Quién lo ve lo decide el servidor
// (arch/v1/domain/privacy/policy-notice.domain.ts); aquí va el texto del último cambio.
export function PrivacyNotice() {
  const [closed, setClosed] = useState(false)
  const [pending, setPending] = useState(false)
  if (closed) return null

  async function dismiss() {
    setPending(true)
    const res = await fetch("/api/policy-notice", { method: "POST" }).catch(() => null)
    setPending(false)
    if (res?.ok) setClosed(true)
    else toast.error("No se pudo cerrar el aviso. Inténtalo de nuevo.")
  }

  return (
    <div className="mx-auto w-full max-w-(--page-max) px-4 pt-4 md:px-8 md:pt-6">
      <section
        aria-labelledby="privacy-notice-title"
        className="flex flex-col gap-3 rounded-xl bg-card p-(--pad-card)"
      >
        <div className="flex flex-col gap-1">
          <h2 id="privacy-notice-title" className="font-semibold">
            Actualizamos la política de privacidad
          </h2>
          <p className="max-w-prose text-callout text-pretty text-ink-2">
            Si conectas un asistente como Claude o ChatGPT, ahora puedes
            permitirle ver los avisos que tu banco te manda por correo: fecha,
            monto, comercio o persona y cuenta. Viene apagado y nadie lo enciende
            por ti.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" asChild>
            <Link href="/privacidad">Ver la política</Link>
          </Button>
          <Button onClick={dismiss} disabled={pending}>
            Entendido
          </Button>
        </div>
      </section>
    </div>
  )
}
