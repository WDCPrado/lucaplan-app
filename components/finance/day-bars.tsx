"use client"

import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from "react"
import { cn } from "@/lib/utils"

export function DayBars({
  days,
  bars,
  top,
  pace,
  index,
  lastIndex,
  tip,
  label,
  onPreview,
  onSelect,
  onFocus,
}: {
  days: string[]
  bars: { spent: boolean; amount: number }[]
  top: number
  pace: number
  index: number
  lastIndex: number
  tip: string
  label: string
  onPreview: (index: number | null) => void
  onSelect: (index: number) => void
  onFocus?: () => void
}) {
  const active = lastIndex >= 0
  const spentDays = bars.filter((bar) => bar.spent).length
  const position = ((Math.max(index, 0) + 0.5) / days.length) * 100
  const height = (value: number) => Math.min(1, Math.max(0, value) / top) * 100
  const clamp = (i: number) => Math.min(lastIndex, Math.max(0, i))
  const indexAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return clamp(Math.floor(((event.clientX - box.left) / box.width) * days.length))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const next = {
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      Home: 0,
      End: lastIndex,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    onPreview(null)
    onSelect(clamp(next))
  }

  return (
    <div
      role={active ? "slider" : undefined}
      tabIndex={active ? 0 : undefined}
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={lastIndex + 1}
      aria-valuenow={Math.max(index, 0) + 1}
      aria-valuetext={tip}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onPointerMove={(event) => active && onPreview(indexAt(event))}
      onPointerDown={(event) => active && onPreview(indexAt(event))}
      onPointerUp={(event) => active && onSelect(indexAt(event))}
      onPointerLeave={() => onPreview(null)}
      onPointerCancel={() => onPreview(null)}
      className="relative cursor-pointer touch-pan-y pt-11 select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
      {index >= 0 && (
        <>
          <span
            aria-hidden
            className="hero-tip absolute top-0 rounded-sm bg-foreground px-2.5 py-1.5 text-callout font-semibold whitespace-nowrap text-hero-ink"
            style={{ left: `${position}%`, transform: `translateX(-${position}%)` }}
          >
            {tip}
          </span>
          <span
            aria-hidden
            className="hero-tip absolute top-8 bottom-6 w-0.5 -translate-x-1/2 bg-foreground/45"
            style={{ left: `${position}%` }}
          />
        </>
      )}
      <div aria-hidden className="relative flex h-36 items-end border-b-2 border-foreground/40 md:h-56">
        {bars.map((bar, i) => (
          <span key={days[i]} className="relative flex h-full min-w-0 flex-1 items-end px-px md:px-0.5">
            {bar.amount > top && (
              <span className="absolute inset-x-0 top-4 z-1 h-1.5 -skew-y-[20deg] bg-background" />
            )}
            <i
              className={cn(
                "day-bar block min-h-[3px] w-full rounded-t-[3px]",
                i === index ? "bg-foreground" : bar.spent ? "bg-day-spent" : "bg-remaining"
              )}
              style={{ height: `${height(bar.amount)}%`, "--i": i } as CSSProperties}
            />
          </span>
        ))}
        {pace > 0 && spentDays > 0 && (
          <span
            className="absolute left-0 border-t-2 border-dashed border-pace"
            style={{ bottom: `${height(pace)}%`, width: `${(spentDays / days.length) * 100}%` }}
          />
        )}
      </div>
      <div aria-hidden className="relative h-6 text-caption leading-6 text-ink-2">
        {days.map((day, i) =>
          i === 0 || (i + 1) % 5 === 0 ? (
            <span
              key={day}
              className="absolute -translate-x-1/2"
              style={{ left: `${((i + 0.5) / days.length) * 100}%` }}
            >
              {Number(day.slice(8, 10))}
            </span>
          ) : null
        )}
      </div>
    </div>
  )
}

export function Legend({ mark, name, className, children }: { mark: ReactNode; name: string; className?: string; children: ReactNode }) {
  return (
    <span className={cn("grid grid-cols-[auto_auto] items-center gap-x-2", className)}>
      {mark}
      <span className="text-ink-2">{name}</span>
      <strong className="col-start-2 text-body whitespace-nowrap max-[22rem]:text-callout">{children}</strong>
    </span>
  )
}
