"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"

const focusOn = (el: HTMLElement | null) => el?.focus({ preventScroll: true })

export function PrivacyNotice({ show }: { show: boolean }) {
  const router = useRouter()
  const [closed, setClosed] = useState(false)
  const [pending, setPending] = useState(false)
  if (closed)
    return (
      <p ref={focusOn} tabIndex={-1} role="status" className="sr-only">
        Aviso cerrado
      </p>
    )
  if (!show) return null

  async function dismiss() {
    if (pending) return
    setPending(true)
    const res = await fetch("/api/policy-notice", { method: "POST" }).catch(() => null)
    setPending(false)
    if (res?.ok) {
      setClosed(true)
      router.refresh()
    } else toast.error("No se pudo cerrar el aviso. Inténtalo de nuevo.")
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
            Al conectar tu banco también se revisan los avisos archivados en Gmail.
            Por defecto se usan reglas. Tú decides si activas Luna para enviar a
            OpenAI palabras y etiquetas de los avisos, si incluyes transferencias
            de otros bancos y si compartes avisos con Claude o ChatGPT. Cada
            permiso se puede retirar por separado.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" asChild>
            <Link href="/privacidad">Ver la política</Link>
          </Button>
          <Button onClick={dismiss} aria-disabled={pending}>
            Entendido
          </Button>
        </div>
      </section>
    </div>
  )
}
