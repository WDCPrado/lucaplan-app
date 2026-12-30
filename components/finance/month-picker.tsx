"use client"

import { useCallback, useRef, useState } from "react"
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { ResponsivePopover } from "@/components/ui/responsive-modal"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { haptic } from "@/lib/haptics"
import { currentPeriod, monthName } from "@/lib/finance-format"

const day = (key: string) =>
  `${key.slice(8, 10)} ${monthName(Number(key.slice(5, 7)))
    .slice(0, 3)
    .toLowerCase()}`
export function periodLabel(
  period: { month: number },
  cycleRange?: { start: string; end: string }
) {
  return cycleRange
    ? `Ciclo ${day(cycleRange.start)} – ${day(cycleRange.end)}`
    : monthName(period.month)
}

export function MonthPicker({
  period,
  id,
  describedBy,
  historyOnly,
  onSelect,
  withYear,
  current,
  className,
  cycleRange,
}: {
  period: { year: number; month: number }
  id?: string
  describedBy?: string
  historyOnly?: boolean
  onSelect: (year: number, month: number) => void
  withYear?: boolean
  current?: { year: number; month: number }
  cycleRange?: { start: string; end: string }
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(period.year)
  const now = current ?? currentPeriod()
  const selectedMonth = useRef<HTMLButtonElement>(null)
  const focusSelected = useCallback((el: HTMLDivElement | null) => {
    if (el)
      requestAnimationFrame(() =>
        selectedMonth.current?.focus({ preventScroll: true })
      )
  }, [])

  return (
    <ResponsivePopover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setYear(period.year)
      }}
      title="Elegir mes"
      align="center"
      className="w-64 p-3"
      trigger={
        <button
          type="button"
          id={id}
          aria-describedby={describedBy}
          className={cn(
            "press group/mp inline-flex min-h-(--ctl) max-w-full min-w-0 items-center justify-center gap-1.5 rounded-md px-3 text-center text-body font-semibold hover:bg-secondary",
            className
          )}
        >
          <span className={cycleRange ? "text-balance" : "truncate"}>
            {periodLabel(period, cycleRange)}
            {withYear && <span className="tabular-nums"> {period.year}</span>}
          </span>
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-ink-3 transition-transform duration-180 ease-(--ease-out) group-data-[state=open]/mp:rotate-180 motion-reduce:transition-none"
          />
        </button>
      }
    >
      <div
        ref={focusSelected}
      >
        <div className="mb-2 flex items-center justify-between">
          <button
            type="button"
            disabled={historyOnly && year <= 1970}
            onClick={() => setYear((y) => y - 1)}
            className="press grid size-(--ctl) place-items-center rounded-md text-ink-2 hover:bg-secondary hover:text-foreground disabled:opacity-40"
            aria-label="Año anterior"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="text-body font-semibold">{year}</span>
          <button
            type="button"
            disabled={historyOnly && year >= now.year}
            onClick={() => setYear((y) => y + 1)}
            className="press grid size-(--ctl) place-items-center rounded-md text-ink-2 hover:bg-secondary hover:text-foreground disabled:opacity-40"
            aria-label="Año siguiente"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
            const selected = year === period.year && m === period.month
            const isNow = year === now.year && m === now.month
            return (
              <button
                type="button"
                ref={selected ? selectedMonth : undefined}
                disabled={historyOnly && year === now.year && m > now.month}
                aria-pressed={selected}
                aria-current={isNow ? "date" : undefined}
                aria-label={`${monthName(m)} ${year}`}
                key={m}
                onClick={() => {
                  haptic("light")
                  setOpen(false)
                  onSelect(year, m)
                }}
                className={cn(
                  "press min-h-(--ctl) rounded-md text-callout transition-colors max-md:min-h-12 max-md:text-body disabled:opacity-40",
                  selected
                    ? "bg-primary font-semibold text-primary-foreground"
                    : "bg-secondary hover:bg-surface-3",
                  !selected && isNow && "ring-2 ring-primary ring-inset"
                )}
              >
                {monthName(m).slice(0, 3)}
              </button>
            )
          })}
        </div>
        {(period.year !== now.year || period.month !== now.month) && (
          <Button
            type="button"
            variant="secondary"
            className="mt-3 w-full"
            onClick={() => {
              haptic("light")
              setOpen(false)
              onSelect(now.year, now.month)
            }}
          >
            Ir a hoy
          </Button>
        )}
      </div>
    </ResponsivePopover>
  )
}
