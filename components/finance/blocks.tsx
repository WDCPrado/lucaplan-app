import * as React from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"

import { limitShares, overflowShares } from "@/lib/plan-bars"
import { spendingColors } from "@/lib/spending-colors"
import { cn } from "@/lib/utils"


export function SectionCard({
  title,
  help,
  action,
  keyLine,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  title?: React.ReactNode
  help?: React.ReactNode
  action?: React.ReactNode
  keyLine?: React.ReactNode
}) {
  const titleId = React.useId()
  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className={cn("flex min-w-0 flex-col", className)}
      {...props}
    >
      {(title || action) && (
        <div className="mb-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
          {title && (
            <div className="flex min-w-0 items-center">
              <h2
                id={titleId}
                className="min-w-0 text-screen-title font-semibold tracking-tight"
              >
                {title}
              </h2>
              {help}
            </div>
          )}
          {action && <div className="-mr-2 flex shrink-0 items-center">{action}</div>}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {keyLine}
        {children}
      </div>
    </section>
  )
}

export function SectionAction({
  className,
  children,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> & { asChild?: boolean }) {
  return (
    <Button asChild={asChild} variant="link" size="sm"
      {...(asChild ? {} : { type: "button" as const })}
      className={cn(
        "min-h-11 gap-1 px-2 text-callout text-primary hover:bg-transparent hover:underline [&_svg]:size-4",
        className
      )}
      {...props}
    >
      {children}
    </Button>
  )
}

export function KeyLine({
  value,
  note,
  className,
}: {
  value: React.ReactNode
  note?: React.ReactNode
  className?: string
}) {
  return (
    <p
      className={cn(
        "mb-3 flex flex-wrap items-baseline gap-x-2 text-title font-semibold text-foreground",
        className
      )}
    >
      <span className="whitespace-nowrap">{value}</span>
      {note && (
        <span className="text-callout font-normal text-ink-2">{note}</span>
      )}
    </p>
  )
}

export function ListRow({
  icon,
  title,
  meta,
  value,
  valueNote,
  chevron = false,
  aside,
  href,
  onClick,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "title" | "onClick"> & {
  icon?: React.ReactNode
  title: React.ReactNode
  meta?: React.ReactNode
  value?: React.ReactNode
  valueNote?: React.ReactNode
  chevron?: boolean
  aside?: React.ReactNode
  href?: string
  onClick?: () => void
}) {
  const id = React.useId()
  const inner = (
    <>
      {icon && <span className="grid size-9 shrink-0 place-items-center">{icon}</span>}
      <span aria-hidden={aside ? true : undefined} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={`${id}-t`} className={cn("font-semibold", href || onClick ? "truncate" : "wrap-anywhere")}>{title}</span>
        {meta && (
          <span className="flex flex-wrap items-center gap-x-2 text-callout text-ink-2">
            {meta}
          </span>
        )}
      </span>
      {aside && <span className="relative z-2 flex min-w-0 shrink items-center">{aside}</span>}
      {(value || valueNote) && (
        <span
          aria-hidden={aside ? true : undefined}
          className="flex shrink-0 flex-col items-end text-right whitespace-nowrap"
        >
          {value && <span id={`${id}-v`} className="font-semibold">{value}</span>}
          {valueNote && (
            <span id={`${id}-n`} className="text-caption text-ink-3">
              {valueNote}
            </span>
          )}
        </span>
      )}
      {chevron && <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />}
    </>
  )
  const rowClass = cn(
    "flex min-h-14 min-w-0 items-center gap-3 py-2 text-left",
    (href || onClick) && "press -mx-3 w-[calc(100%+1.5rem)] px-3 hover:bg-secondary",
    aside && "relative",
    className
  )
  if (aside) {
    const cover = "absolute inset-0 z-1 rounded-[inherit]"
    const labelledBy = [`${id}-t`, value && `${id}-v`, valueNote && `${id}-n`]
      .filter(Boolean)
      .join(" ")
    return (
      <div className={rowClass} {...props}>
        {href ? (
          <a href={href} aria-labelledby={labelledBy} className={cover} />
        ) : onClick ? (
          <button type="button" onClick={onClick} aria-labelledby={labelledBy} className={cover} />
        ) : null}
        {inner}
      </div>
    )
  }
  if (href)
    return (
      <a href={href} className={rowClass} {...(props as React.ComponentProps<"a">)}>
        {inner}
      </a>
    )
  if (onClick)
    return (
      <button
        type="button"
        onClick={onClick}
        className={rowClass}
        {...(props as React.ComponentProps<"button">)}
      >
        {inner}
      </button>
    )
  return (
    <div className={rowClass} {...props}>
      {inner}
    </div>
  )
}

export function IconTile({
  color,
  className,
  children,
}: {
  color?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <span
      style={{ "--cat": color ?? "var(--ink-3)" } as React.CSSProperties}
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-sm bg-[color-mix(in_srgb,var(--cat)_16%,var(--card))] text-[color-mix(in_srgb,var(--cat)_62%,var(--foreground))] dark:bg-[color-mix(in_srgb,var(--cat)_20%,var(--card))] dark:text-[color-mix(in_srgb,var(--cat)_70%,var(--foreground))] [&_svg]:size-[1.125rem]",
        className
      )}
    >
      {children}
    </span>
  )
}

const noticeTone = {
  warn: "bg-warning-soft text-warning",
  alert: "bg-destructive-soft text-destructive",
  accent: "bg-primary-soft text-primary",
} as const

export function InlineNotice({
  tone = "warn",
  label,
  value,
  icon,
  onClick,
  wrap = false,
  className,
}: {
  tone?: keyof typeof noticeTone
  wrap?: boolean
  label: React.ReactNode
  value?: React.ReactNode
  icon?: React.ReactNode
  onClick?: () => void
  className?: string
}) {
  const cls = cn(
    "flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 text-left text-callout [&_svg]:size-4 [&_svg]:shrink-0",
    noticeTone[tone],
    wrap && "py-2",
    onClick && "press hover:brightness-97",
    className
  )
  const inner = (
    <>
      {icon}
      <span className={cn("min-w-0 flex-1", wrap ? "text-pretty" : "truncate")}>{label}</span>
      {value && <span className="font-semibold whitespace-nowrap">{value}</span>}
      {onClick && <ChevronRight aria-hidden />}
    </>
  )
  return onClick ? (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  ) : (
    <div role="status" className={cls}>
      {inner}
    </div>
  )
}

export function ProgressBar({
  value,
  committed = 0,
  max,
  tone = "default",
  spending = false,
  label,
  decorative = false,
  className,
}: {
  value: number
  committed?: number
  max: number
  tone?: "default" | "warn" | "alert"
  spending?: boolean
  label: string
  decorative?: boolean
  className?: string
}) {
  const { spent, committed: reserved, over } = limitShares(value, committed, max)
  const t = over ? "alert" : tone
  const ariaMax = Math.max(1, max)
  const overflow = spending ? overflowShares(value, committed, max) : null
  return (
    <div
      {...(decorative
        ? { "aria-hidden": true }
        : {
            role: "meter",
            "aria-label": label,
            "aria-valuemin": 0,
            "aria-valuemax": ariaMax,
            "aria-valuenow": Math.max(0, Math.min(value, ariaMax)),
          })}
      className={cn(
        "mx-0.5 flex -skew-x-[14deg] gap-0.5",
        overflow ? "h-4 items-end" : "h-2.5 overflow-hidden bg-track",
        className
      )}
    >
      {overflow ? (
        <>
          <OverflowPart share={overflow.inside.spent} className={cn("h-2.5", spendingColors(value, max).bar, overflow.over.spent > 0 && "opacity-50")} />
          <OverflowPart share={overflow.inside.committed} className="h-2.5 bg-committed-bar opacity-50" />
          <OverflowPart share={overflow.over.spent} className="bar-overflow h-4 bg-spent-high" />
          <OverflowPart share={overflow.over.committed} className="bar-overflow h-4 bg-committed-bar" />
        </>
      ) : (
        <>
          <i
            style={{ width: spent + "%" }}
            className={cn("bar-grow block", spending ? spendingColors(value, max).bar : t === "alert" ? "bg-destructive-bar" : t === "warn" ? "bg-warning-bar" : "bg-bar")}
          />
          {reserved > 0 && <i style={{ width: reserved + "%" }} className={cn("bar-grow block bg-committed-bar", spending && "ml-auto origin-right!")} />}
        </>
      )}
    </div>
  )
}

function OverflowPart({ share, className }: { share: number; className: string }) {
  if (share <= 0) return null
  return <i style={{ flex: `${share} 1 0%` }} className={cn("bar-grow block min-w-0.5", className)} />
}

const MAX_SEGMENTS = 36

export function InstallmentBar({
  paid,
  due = 0,
  total,
  className,
}: {
  paid: number
  due?: number
  total: number
  className?: string
}) {
  if (total > MAX_SEGMENTS)
    return <ProgressBar value={paid} committed={due} max={total} decorative label="Cuotas" className={className} />
  return (
    <span aria-hidden className={cn("mx-0.5 flex h-2.5 gap-0.5", total <= 12 && "gap-[3px]", className)}>
      {Array.from({ length: total }, (_, i) => (
        <i
          key={i}
          className={cn(
            "bar-grow block min-w-0 flex-1 -skew-x-[14deg]",
            i < paid ? "bg-bar" : i < paid + due ? "bg-committed-bar" : "bg-track"
          )}
          style={{ animationDelay: `${i * 25}ms` }}
        />
      ))}
    </span>
  )
}

export function Chevron({ className }: { className?: string }) {
  return (
    <ChevronDown
      aria-hidden
      className={cn(
        "size-4 shrink-0 text-ink-3 transition-transform duration-180 ease-(--ease-out) group-aria-expanded:rotate-180 group-data-[state=open]:rotate-180 motion-reduce:transition-none",
        className
      )}
    />
  )
}
