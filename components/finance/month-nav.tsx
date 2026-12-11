"use client"

import { startTransition, useOptimistic, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { ButtonGroup, ButtonGroupItem } from "@/components/ui/button-group"
import { cn } from "@/lib/utils"
import { haptic } from "@/lib/haptics"
import { MonthPicker, periodLabel } from "./month-picker"

type Period = { year: number; month: number }

/**
 * Selector de mes/ciclo de la barra superior, el mismo en Inicio y Movimientos: una sola superficie
 * (borde, radio 8, alto --ctl) con flechas a los lados y el mes al centro, que abre el MonthPicker.
 * En móvil ocupa todo el ancho libre; en escritorio mide lo suyo.
 *
 * El cambio es optimista: la etiqueta se mueve al toque y entra deslizándose desde el lado de la
 * navegación; la página llega después. Fuera del mes en curso aparece «Hoy» en la misma fila y la
 * cápsula le hace sitio.
 *
 * `disabled`: la misma cápsula, del mismo ancho, con el período en curso atenuado y sin acción. La
 * pone el marco en las vistas sin selector de mes, así la fila superior es igual en todas.
 */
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
    "grid w-(--ctl) shrink-0 place-items-center text-ink-2",
    disabled ? "idle-ink" : "press hover:bg-secondary hover:text-foreground"
  )

  return (
    <div
      role={disabled ? "group" : undefined}
      aria-label={disabled ? "Período en curso" : undefined}
      aria-disabled={disabled || undefined}
      className="flex w-full min-w-0 items-center md:w-auto"
    >
      <ButtonGroup
        aria-label="Elegir período"
        disabled={disabled}
        className="flex h-(--ctl) min-w-0 flex-1 items-stretch rounded-full bg-card md:flex-none"
      >
        <ButtonGroupItem
          type="button"
          onClick={() => step(-1)}
          disabled={disabled}
          className={arrow}
          aria-label="Mes anterior"
        >
          <ChevronLeft className="size-4" />
        </ButtonGroupItem>
        <div
          aria-live="polite"
          className="flex min-w-0 flex-1 items-center justify-center overflow-hidden border-x border-border md:min-w-42"
        >
          {disabled ? (
            <span className="idle-ink flex max-w-full items-center truncate px-3 text-body font-semibold">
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
                grouped
                period={shown}
                current={current}
                // El rango del ciclo es el de la página: mientras llega la nueva solo se ve el mes.
                cycleRange={
                  shown.year === period.year && shown.month === period.month
                    ? cycleRange
                    : undefined
                }
                onSelect={go}
                className="min-h-0 self-stretch rounded-none"
              />
            </span>
          )}
        </div>
        <ButtonGroupItem
          type="button"
          onClick={() => step(1)}
          disabled={disabled}
          className={arrow}
          aria-label="Mes siguiente"
        >
          <ChevronRight className="size-4" />
        </ButtonGroupItem>
      </ButtonGroup>
      {/* «Hoy» entra en la fila: su columna crece de 0 y la cápsula se encoge al mismo ritmo. */}
      <div
        inert={isCurrent}
        className={cn(
          // En móvil «Hoy» vive en la hoja «Elegir mes»: la barra queda avatar · mes · búsqueda, como en G.
          "grid transition-[grid-template-columns,opacity] duration-260 ease-(--ease-out) motion-reduce:transition-none max-md:hidden",
          isCurrent
            ? "grid-cols-[0fr] opacity-0"
            : "grid-cols-[1fr] opacity-100"
        )}
      >
        {/* Recorta solo mientras está escondido. */}
        <div className={cn("min-w-0", isCurrent && "overflow-hidden")}>
          <button
            type="button"
            onClick={() => {
              haptic("light")
              go(current.year, current.month)
            }}
            className="press ml-2 h-(--ctl) rounded-md border border-border bg-card px-4 text-callout font-semibold whitespace-nowrap hover:border-rule-strong"
          >
            Hoy
          </button>
        </div>
      </div>
    </div>
  )
}
