"use client"

import { startTransition, useOptimistic, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { haptic } from "@/lib/haptics"
import { MonthPicker, periodLabel } from "./month-picker"

type Period = { year: number; month: number }

// Período de la barra superior. En vistas sin navegación de mes conserva el período
// en curso, atenuado. El selector cambia al toque mientras llega la página.
export function MonthNav({
  period,
  current,
  cycleRange,
  onNavigate,
  disabled,
}: {
  period: Period
  current: Period // mes en curso según el modo
  cycleRange?: { start: string; end: string } // rango del ciclo en modo tarjeta
  onNavigate: (year: number, month: number) => void // navega (router.push); va en una transición
  disabled?: boolean
}) {
  const [shown, setShown] = useOptimistic(period)
  // Dirección de la última navegación, derivada en render al cambiar el período mostrado.
  const key = shown.year * 12 + shown.month
  const [anim, setAnim] = useState({ key, dir: 0 })
  if (anim.key !== key) setAnim({ key, dir: key > anim.key ? 1 : -1 })
  const isCurrent = shown.year === current.year && shown.month === current.month

  function go(year: number, month: number) {
    startTransition(() => {
      setShown({ year, month })
      onNavigate(year, month)
    })
  }
  function step(delta: number) {
    haptic("light")
    const d = new Date(Date.UTC(shown.year, shown.month - 1 + delta, 1))
    go(d.getUTCFullYear(), d.getUTCMonth() + 1)
  }

  // Deshabilitado, flechas y etiqueta van a media tinta (`idle-ink`, globals.css): se leen pero no
  // invitan a tocar.
  const arrow = cn(
    "grid size-(--ctl) shrink-0 place-items-center rounded-sm text-ink-2",
    disabled ? "idle-ink" : "press hover:bg-secondary hover:text-foreground"
  )

  return (
    <div
      role="group"
      aria-label={disabled ? "Período en curso" : "Elegir período"}
      aria-disabled={disabled || undefined}
      className="flex w-full min-w-0 items-center md:w-auto"
    >
      <div className="flex min-w-0 flex-1 items-center bg-background md:flex-initial">
        <button
          type="button"
          onClick={() => step(-1)}
          disabled={disabled}
          className={arrow}
          aria-label="Mes anterior"
        >
          <ChevronLeft className="size-4" />
        </button>
        <div
          aria-live="polite"
          className="flex min-w-0 flex-1 items-center justify-center overflow-hidden md:min-w-36"
        >
          {disabled ? (
            <span className="idle-ink text-center text-callout font-semibold text-balance sm:text-body">
              {periodLabel(period, cycleRange)}
            </span>
          ) : (
            <span
              key={key}
              className={cn(
                "flex min-w-0 justify-center",
                anim.dir > 0 && "month-in-next",
                anim.dir < 0 && "month-in-prev"
              )}
            >
              <MonthPicker
                period={shown}
                current={current}
                // El rango del ciclo es el de la página: mientras llega la nueva solo se ve el mes.
                cycleRange={
                  shown.year === period.year && shown.month === period.month
                    ? cycleRange
                    : undefined
                }
                onSelect={go}
                className={cn(
                  "px-1 text-callout max-[375px]:[&_svg]:hidden sm:px-3 sm:text-body",
                  cycleRange && "max-sm:text-caption"
                )}
              />
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => step(1)}
          disabled={disabled}
          className={arrow}
          aria-label="Mes siguiente"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      {/* En móvil «Hoy» vive en la hoja «Elegir mes». */}
      {!isCurrent && (
        <button
          type="button"
          onClick={() => {
            haptic("light")
            go(current.year, current.month)
          }}
          className="ml-2 hidden h-(--ctl) shrink-0 px-2 text-callout font-semibold text-primary hover:underline md:block"
        >
          Hoy
        </button>
      )}
    </div>
  )
}
