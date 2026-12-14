"use client"

import { type ReactNode, useOptimistic, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { es } from "date-fns/locale"
import { toast } from "sonner"
import { ArrowDown, ArrowUpRight, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { ResponsivePopover } from "@/components/ui/responsive-modal"
import { haptic } from "@/lib/haptics"
import { formatCLP, monthName, usagePct } from "@/lib/finance-format"
import { closedPeriodLine } from "@/lib/period-status"
import { estimateClosing, type PeriodMode } from "@/arch/shared/billing-cycle"
import { PlanSummary, type PlanInput } from "./financial-health-meter"
import { Segmented } from "./segmented"

export function MonthStatus({
  period,
  globalLimit,
  children,
  onOpenPlan,
  remainingToAllocate,
}: {
  period: { year: number; month: number }
  globalLimit: number | null
  children: ReactNode
  onOpenPlan: () => void
  remainingToAllocate: number | null
}) {
  return (
    <section aria-labelledby="plan-title" className="min-w-0">
      <div className="mb-3 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <h2 id="plan-title" className="text-screen-title font-semibold tracking-tight">
          Mi plan
        </h2>
        <div className="flex flex-wrap items-center gap-x-4 text-callout font-semibold text-primary">
          <a
            href="#cuentas"
            className="inline-flex min-h-(--ctl) items-center gap-1 hover:underline @min-[50rem]/home:hidden"
          >
            Cuentas <ArrowDown aria-hidden className="size-4" />
          </a>
          {globalLimit !== null && (
            <Button
              variant="link"
              onClick={onOpenPlan}
              className="h-auto min-h-(--ctl) flex-col-reverse items-end gap-0 px-0 text-callout hover:bg-transparent @min-[50rem]/home:flex-row @min-[50rem]/home:items-center @min-[50rem]/home:gap-3"
            >
              {remainingToAllocate !== null && remainingToAllocate !== 0 && (
                <span className="text-caption font-normal text-ink-2">
                  {remainingToAllocate < 0 ? "Asignado de más" : "Sin asignar"} {formatCLP(Math.abs(remainingToAllocate))}
                </span>
              )}
              <span className="inline-flex items-center gap-1 group-hover/button:underline">
                Ajustar plan <ArrowUpRight aria-hidden />
              </span>
            </Button>
          )}
        </div>
      </div>
      {globalLimit === null && (
        <Button onClick={onOpenPlan} className="mb-4 self-start">
          Definir tope de {monthName(period.month).toLowerCase()}
        </Button>
      )}
      {children}
    </section>
  )
}

export function PeriodSummary({
  period,
  current,
  status,
  daysLeft,
  globalLimit,
  plan,
}: {
  period: { year: number; month: number }
  current: { year: number; month: number }
  status: "current" | "closed" | "future"
  daysLeft: number
  globalLimit: number | null
  plan: PlanInput
}) {
  const closed = status === "closed"
  // El período incluye hoy. El contador indica días completos hasta el cierre.
  const left = Math.max(0, daysLeft - 1)
  const closing = left === 0 ? "Cierra hoy" : `Cierra en ${left} ${left === 1 ? "día" : "días"}`
  const usedPct = globalLimit === null ? null : usagePct(plan.spent, globalLimit)
  return (
    <>
      {globalLimit !== null && status !== "current" && (
        <p className="mb-4 text-body font-semibold text-pretty">
          {closedPeriodLine({ period, current, globalLimit, spent: plan.spent })}
          {closed && usedPct !== null && <span className="text-callout font-normal text-ink-2"> · {Math.round(usedPct)}% del tope usado</span>}
        </p>
      )}
      <PlanSummary {...plan} closed={closed} limit={globalLimit} subtitle={status === "current" ? closing : undefined} />
    </>
  )
}

// «23 sep», del "YYYY-MM-DD" civil sin pasar por la zona horaria.
export function shortDate(day: string): string {
  const m = monthName(Number(day.slice(5, 7)))
    .slice(0, 3)
    .toLowerCase()
  return `${Number(day.slice(8, 10))} ${m}`
}

async function apiError(res: Response | null, fallback: string) {
  const data = await res?.json().catch(() => null)
  return typeof data?.error === "string" ? data.error : fallback
}

/**
 * Período del plan: mes calendario o ciclo de la tarjeta. Vive en «Ajustar plan». Optimista: el
 * segmento cambia al toque y, al terminar la transición (guardado + refresco), vuelve solo a lo que
 * diga el servidor: si falló, al modo anterior, con un toast.
 */
export function PeriodModeControl({ mode: savedMode }: { mode: PeriodMode }) {
  const router = useRouter()
  const [mode, setOptimisticMode] = useOptimistic(savedMode)
  const [pending, startTransition] = useTransition()

  function changeMode(next: PeriodMode) {
    haptic("light")
    startTransition(async () => {
      setOptimisticMode(next)
      const res = await fetch("/api/period-mode", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: next }),
      }).catch(() => null)
      if (!res?.ok) {
        toast.error(await apiError(res, "No se pudo cambiar el modo."))
        return
      }
      // Al mes en curso del modo nuevo: con el modo tarjeta, el 28/09 ya es octubre.
      if (window.location.search) router.push("/dashboard")
      else router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <Segmented
        label="Período del plan"
        value={mode}
        disabled={pending}
        onChange={changeMode}
        options={[
          { value: "calendar", label: "Mes calendario" },
          { value: "card_cycle", label: "Ciclo de tarjeta" },
        ]}
      />
      <p className="px-4 text-caption text-ink-3">
        Cada modo conserva su tope de gasto, topes por categoría e ingresos planificados. Ambos incluyen cuenta corriente y tarjeta.
      </p>
    </div>
  )
}

/**
 * El cierre del mes en pantalla, como fila de Ajustes en «Ajustar plan» (solo en modo tarjeta). Se
 * estima (7.º día hábil desde el fin de mes) y se corrige con un calendario limitado a los días de
 * ese mes. Con una corrección guardada, «Usar estimado» la borra.
 */
export function ClosingPicker({
  period,
  closing,
  disabled = false,
}: {
  period: { year: number; month: number }
  closing: { date: string; estimated: boolean; estimate?: string }
  disabled?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const mes = monthName(period.month).toLowerCase()
  const estimate = closing.estimate ?? estimateClosing(period.year, period.month)
  const [y, m, d] = closing.date.split("-").map(Number)

  async function save(date: string | null) {
    setSaving(true)
    const res = await fetch("/api/card-closing", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ year: period.year, month: period.month, date }),
    }).catch(() => null)
    setSaving(false)
    if (!res?.ok) {
      toast.error(await apiError(res, "No se pudo guardar el cierre."))
      return
    }
    haptic("light")
    setOpen(false)
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="tone-rows [&>*]:px-4">
        <ResponsivePopover
          open={open}
          onOpenChange={setOpen}
          title={`Cierre de ${mes}`}
          align="end"
          className="w-auto gap-2 p-3"
          trigger={
              <button
                type="button"
                disabled={disabled}
                aria-label={`Cierre de la tarjeta en ${mes}: ${shortDate(closing.date)}${closing.estimated ? ", estimado" : ""}${disabled ? ". Solo se usa en modo ciclo de tarjeta" : ". Cambiar"}`}
                className="press flex min-h-11 w-full items-center gap-2 py-2.5 text-left disabled:opacity-45"
              >
                <span className="min-w-0 flex-1 text-body">Cierre de la tarjeta</span>
                <span className="text-body whitespace-nowrap text-ink-2">
                  {shortDate(closing.date)}
                </span>
                {closing.estimated && (
                  <span className="text-caption text-ink-3">
                    Estimado
                  </span>
                )}
                <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
              </button>
          }
        >
          <p className="px-1 text-caption text-ink-3 max-md:hidden">Cierre de {mes}</p>
            <Calendar
              mode="single"
              locale={es}
              month={new Date(period.year, period.month - 1, 1)}
              disableNavigation
              showOutsideDays={false}
              disabled={saving}
              selected={new Date(y, m - 1, d)}
              onSelect={(day) => {
                if (!day) return
                const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`
                // El mismo día no es una corrección: cerrar sin guardar.
                if (key !== closing.date) void save(key)
                else setOpen(false)
              }}
              // El mes ya lo dice el título de arriba: su encabezado solo dejaba una fila vacía.
              classNames={{ nav: "hidden", month_caption: "sr-only" }}
              className="p-0"
            />
        </ResponsivePopover>
        {!closing.estimated && (
          <button
            type="button"
            disabled={saving || disabled}
            onClick={() => void save(null)}
            className="press flex min-h-11 w-full items-center py-2.5 text-left text-callout font-semibold text-primary disabled:opacity-45"
          >
            Usar estimado ({shortDate(estimate)})
          </button>
        )}
      </div>
      <p className="px-4 text-caption text-ink-3">
        El ciclo va del día después del cierre anterior hasta este día.
      </p>
    </div>
  )
}
