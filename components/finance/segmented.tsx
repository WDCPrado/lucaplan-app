"use client"

import { ControlLens } from "@/components/ui/control-glass"

import { cn } from "@/lib/utils"
import { RadioGroup } from "radix-ui"

/**
 * Control segmentado: una sola superficie de tono (surface-2, radio 8, alto --ctl) con el segmento
 * elegido en superficie que se desliza. Un solo estilo activo para todas las opciones (el color no
 * cambia según qué se elige).
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
  className,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  label: string // nombre del grupo para lectores de pantalla
  disabled?: boolean
  className?: string
}) {
  return (
    <RadioGroup.Root
      data-glass-host=""
      value={value}
      onValueChange={(next) => onChange(next as T)}
      disabled={disabled}
      orientation="horizontal"
      aria-label={label}
      className={cn(
        "relative flex min-h-(--ctl) rounded-md bg-secondary p-1",
        className
      )}
    >
      <ControlLens value={value} disabled={disabled} />
      {options.map((o) => {
        const active = o.value === value
        return (
          <RadioGroup.Item
            value={o.value}
            key={o.value}
            disabled={disabled}
            className={cn(
              "relative flex-1 rounded-sm px-3 text-callout font-semibold whitespace-nowrap transition-colors disabled:opacity-45",
              active ? "text-foreground" : "text-ink-2 hover:text-foreground"
            )}
          >
            {active && (
              <span
                aria-hidden
                data-glass-highlight=""
                className="pointer-events-none absolute inset-0 rounded-sm bg-card shadow-thumb [[data-glass-moving]_&]:opacity-0"
              />
            )}
            <span className="relative">{o.label}</span>
          </RadioGroup.Item>
        )
      })}
    </RadioGroup.Root>
  )
}
