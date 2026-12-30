"use client"

import { useId } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import type { z } from "zod"
import { toast } from "sonner"
import { Input } from "@/components/ui/input"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { haptic } from "@/lib/haptics"
import { voidThirdPartySchema } from "@/lib/schemas/third-party-fund"
import type { ThirdPartyEntryDTO } from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"
import { FinanceField } from "../finance-form-field"
import { voidEntry } from "./http"

const CONSEQUENCE: Record<ThirdPartyEntryDTO["kind"], string> = {
  received: "El abono deja de estar reservado y vuelve a tus movimientos como antes.",
  returned: "El cargo vuelve a contar como gasto y el monto queda otra vez por devolver.",
  spent: "El gasto vuelve a contar entero en su categoría y el monto queda otra vez por devolver.",
}

export function VoidEntryModal({
  entry,
  onOpenChange,
  onVoided,
}: {
  entry: { id: string; kind: ThirdPartyEntryDTO["kind"] } | null
  onOpenChange: (open: boolean) => void
  onVoided: () => void
}) {
  const formId = useId()
  const form = useForm<z.infer<typeof voidThirdPartySchema>>({
    resolver: zodResolver(voidThirdPartySchema),
    defaultValues: { reason: "" },
  })
  const { errors, isSubmitting } = form.formState
  const close = (open: boolean) => {
    if (!open) form.reset()
    onOpenChange(open)
  }

  async function submit({ reason }: { reason: string }) {
    if (!entry) return
    try {
      await voidEntry(entry.id, reason)
      haptic("success")
      toast.success("Movimiento quitado del fondo")
      close(false)
      onVoided()
    } catch (e) {
      haptic("error")
      form.setError("root", { message: e instanceof Error ? e.message : "No se pudo quitar del fondo." })
    }
  }

  return (
    <ResponsiveModal
      open={entry !== null}
      onOpenChange={close}
      title="Quitar del fondo"
      cancel={{ label: "Cancelar", disabled: isSubmitting, onClick: () => close(false) }}
      primary={{ label: "Quitar", form: formId, busy: isSubmitting }}
    >
      <form id={formId} noValidate onSubmit={form.handleSubmit(submit)} className="flex flex-col gap-5">
        {errors.root && (
          <p role="alert" className="rounded-md bg-destructive-soft px-3 py-2 text-callout text-destructive">
            {errors.root.message}
          </p>
        )}
        <p className="text-callout text-ink-2">
          {entry && CONSEQUENCE[entry.kind]} El registro se conserva en el historial.
        </p>
        <FinanceField id={`${formId}-reason`} label="Motivo" error={errors.reason?.message}>
          <Input
            id={`${formId}-reason`}
            {...form.register("reason")}
            placeholder="Ejemplo: era un pago para mí"
            aria-invalid={!!errors.reason}
            aria-describedby={errors.reason ? `${formId}-reason-error` : undefined}
          />
        </FinanceField>
      </form>
    </ResponsiveModal>
  )
}
