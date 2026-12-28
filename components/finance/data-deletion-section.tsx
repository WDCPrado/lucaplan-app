"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { haptic } from "@/lib/haptics"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { ModalDangerRow } from "@/components/ui/responsive-modal"

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CL", {
    dateStyle: "long",
    timeZone: "America/Santiago",
  })

/** Pedir el borrado de la cuenta con todos sus datos, o cancelarlo mientras no llegue la fecha. */
export function DataDeletionSection({
  scheduledFor,
  graceDays,
}: {
  scheduledFor: string | null // ISO; null = sin solicitud pendiente
  graceDays: number
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  // Al cambiar de estado se reemplaza el botón que tenía el foco: lo recibe el que aparece.
  const [changed, setChanged] = useState(false)

  async function send(method: "POST" | "DELETE") {
    setBusy(true)
    const res = await fetch("/api/data-deletion", { method }).catch(() => null)
    const data = (await res?.json().catch(() => null)) as {
      scheduledFor?: string
      error?: string
    } | null
    setBusy(false)
    if (!res?.ok) {
      haptic("error")
      toast.error(
        data?.error ??
          (method === "POST"
            ? "No se pudo guardar la solicitud. Intenta de nuevo."
            : "No se pudo cancelar la solicitud. Intenta de nuevo.")
      )
      return
    }
    haptic("success")
    setChanged(true)
    toast.success(
      data?.scheduledFor
        ? `Tus datos se borrarán el ${longDate(data.scheduledFor)}.`
        : "Solicitud cancelada. Tus datos se conservan."
    )
    router.refresh()
  }

  if (scheduledFor)
    return (
      <section
        aria-labelledby="data-deletion-title"
        className="flex flex-col gap-3 rounded-xl bg-destructive-soft p-4"
      >
        <div>
          <h3 id="data-deletion-title" className="font-semibold">
            Tus datos se borrarán el {longDate(scheduledFor)}
          </h3>
          <p className="mt-1 text-callout text-pretty text-ink-2">
            Hasta ese día puedes cancelar la solicitud. Mientras tanto no leemos
            tu correo.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          aria-busy={busy || undefined}
          autoFocus={changed}
          onClick={() => send("DELETE")}
          className="min-h-11 w-full"
        >
          {busy ? "Cancelando…" : "Cancelar solicitud"}
        </Button>
      </section>
    )

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <ModalDangerRow
          disabled={busy}
          aria-busy={busy || undefined}
          autoFocus={changed}
        >
          {busy ? "Guardando la solicitud…" : "Borrar mis datos"}
        </ModalDangerRow>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            ¿Borrar tu cuenta y todos tus datos?
          </AlertDialogTitle>
          <AlertDialogDescription>
            En {graceDays} días se borrarán para siempre tu cuenta, bancos,
            movimientos, categorías y presupuestos. Hasta entonces puedes
            cancelar en Perfil. Desde ahora dejaremos de leer tu correo.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => send("POST")}>
            Borrar mis datos
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
