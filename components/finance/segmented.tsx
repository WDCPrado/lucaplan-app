"use client"

import { cn } from "@/lib/utils"
import { RadioGroup } from "radix-ui"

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
      value={value}
      onValueChange={(next) => onChange(next as T)}
      disabled={disabled}
      orientation="horizontal"
      aria-label={label}
      className={cn(
        "relative flex min-h-(--ctl) rounded-md bg-secondary",
        className
      )}
    >
      {options.map((o) => {
        const active = o.value === value
        return (
          <RadioGroup.Item
            value={o.value}
            key={o.value}
            disabled={disabled}
            className={cn(
              "relative min-h-(--ctl) min-w-0 flex-1 rounded-sm px-2 py-1.5 text-callout font-semibold text-balance transition-colors disabled:opacity-45",
              active ? "text-foreground" : "text-ink-2 hover:text-foreground"
            )}
          >
            {active && (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-1 rounded-sm bg-card shadow-thumb"
              />
            )}
            <span className="relative">{o.label}</span>
          </RadioGroup.Item>
        )
      })}
    </RadioGroup.Root>
  )
}
