"use client"

import { type CSSProperties, type KeyboardEvent, type PointerEvent, useState } from "react"
import { ArrowUpRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatCLP, monthName } from "@/lib/finance-format"
import { monthBars } from "@/lib/month-bars"
import { closedPeriodLine } from "@/lib/period-status"
import { closingDeficit } from "@/arch/v1/domain/finance/budget-period.domain"
import type { BudgetViewDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { shortDate } from "./month-status"

type Period = { year: number; month: number }

const plural = (n: number) => `${n} ${n === 1 ? "día" : "días"}`

export function MonthHero({
  period,
  current,
  status,
  budget,
  days,
  lastIndex,
  daysLeft,
  selectedDay,
  chargedDays,
  onSelectDay,
  onOpenPlan,
}: {
  period: Period
  current: Period
  status: "current" | "closed" | "future"
  budget: BudgetViewDTO
  days: string[]
  lastIndex: number
  daysLeft: number
  selectedDay: string
  chargedDays: Set<string>
  onSelectDay: (day: string) => void
  onOpenPlan: () => void
}) {
  const [preview, setPreview] = useState<number | null>(null)
  const closed = status === "closed"
  const { spendable, globalPace } = budget
  const { bars, allowance, pace, diff, top } = monthBars({
    daily: globalPace.daily,
    budget: globalPace.budget,
    available: closed ? 0 : spendable.amount,
    lastIndex,
    daysLeft: status === "future" ? days.length : daysLeft,
  })
  const index = Math.min(preview ?? days.indexOf(selectedDay), lastIndex)
  const past = index >= 0 && index < lastIndex && (!closed || preview !== null)
  const figure = past ? bars[index].amount : closed ? budget.spent : spendable.amount
  const amount = formatCLP(Math.abs(figure))
  const deficit = closed ? closingDeficit(budget) : 0

  const label = past
    ? figure < 0 ? "Te devolvieron" : "Gastaste"
    : closed
      ? "Gastaste"
      : status === "future"
        ? figure < 0 ? "Te faltarían" : "Tendrás"
        : figure < 0 ? "Te pasaste por" : "Te quedan"
  const tail = past
    ? `el ${shortDate(days[index])}, sin pagos fijos`
    : closed || status === "future"
      ? `en ${monthName(period.month).toLowerCase()}`
      : figure < 0
        ? `y quedan ${plural(daysLeft)}`
        : `para gastar en ${plural(daysLeft)}`

  const position = ((Math.max(index, 0) + 0.5) / days.length) * 100
  const height = (value: number) => Math.min(1, Math.max(0, value) / top) * 100
  const share = (value: number) =>
    budget.globalLimit ? Math.min(100, Math.max(0, (value / budget.globalLimit) * 100)) : 100
  const isToday = status === "current" && index === lastIndex
  const dayName = index >= 0 ? (isToday ? "Hoy" : shortDate(days[index])) : ""
  const spentThatDay = index >= 0 ? bars[index].amount : 0
  const tip =
    spentThatDay !== 0
      ? `${dayName}: ${formatCLP(spentThatDay)}`
      : `${dayName}: ${chargedDays.has(days[index]) ? "solo gastos fuera del ritmo" : "sin gastos"}`

  const indexAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const at = Math.floor(((event.clientX - box.left) / box.width) * days.length)
    return Math.min(lastIndex, Math.max(0, at))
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
    setPreview(null)
    onSelectDay(days[Math.min(lastIndex, Math.max(0, next))])
  }

  return (
    <section aria-labelledby="plan-title" className="cobalt bg-background text-foreground">
      <div className="@container/hero mx-auto grid w-full max-w-(--page-max) grid-cols-1 items-end gap-x-[5%] gap-y-5 px-4 pt-3 pb-5 md:px-8 md:pt-6 md:pb-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="@container min-w-0">
          <h2 id="plan-title" className="text-[clamp(1.625rem,3.2vw,2.75rem)] leading-[1.08] font-semibold tracking-[-0.03em]">
            {label}
            <span
              className={cn(
                "block leading-none whitespace-nowrap",
                past || closed ? "text-foreground" : figure < 0 ? "text-destructive" : "text-remaining"
              )}
              style={{ fontSize: `min(9rem, 21cqi, ${168 / amount.length}cqi)` }}
            >
              {amount}
            </span>
            {tail}
          </h2>
          {status !== "current" && budget.globalLimit !== null && (
            <p className="mt-3 text-body text-pretty text-ink-2">
              {closedPeriodLine({ period, current, globalLimit: budget.globalLimit, spent: budget.spent })}
            </p>
          )}
          {deficit > 0 && (
            <p className="mt-1 text-body text-ink-2">
              Pasan al mes siguiente <strong className="whitespace-nowrap text-foreground">{formatCLP(deficit)}</strong> de déficit
            </p>
          )}
          {!closed && spendable.limitedBy === "plan" && spendable.margin > Math.max(0, spendable.amount) && (
            <p className="mt-3 text-callout text-ink-2">
              Tus ingresos dejan un margen de {formatCLP(spendable.margin)}
            </p>
          )}
          {budget.exchangeRateUnavailable && (
            <p className="mt-2 text-callout text-ink-2">USD excluidos por falta de tipo de cambio.</p>
          )}
          {budget.globalLimit !== null && (
            <div
              role="img"
              aria-label={`Gastado ${formatCLP(budget.spent)} y ${closed ? "por conciliar" : "comprometido"} ${formatCLP(budget.committed)} de un tope de ${formatCLP(budget.globalLimit)}`}
              className="mx-0.5 mt-5 flex h-2.5 max-w-md -skew-x-[14deg] overflow-hidden bg-secondary"
            >
              <i className="bg-foreground" style={{ width: `${share(budget.spent)}%` }} />
              <i className="bg-pace" style={{ width: `${closed ? 0 : Math.min(share(budget.committed), 100 - share(budget.spent))}%` }} />
            </div>
          )}
          <dl className="mt-3 flex max-w-md flex-wrap justify-between gap-x-4 gap-y-2">
            {[
              ["Gastado", budget.spent],
              [closed ? "Por conciliar" : "Comprometido", budget.committed],
              ...(budget.globalLimit !== null ? [["Tope", budget.globalLimit]] : []),
            ].map(([name, value]) => (
              <div key={name}>
                <dt className="text-callout text-ink-2">{name}</dt>
                <dd className="text-title font-semibold whitespace-nowrap">{formatCLP(Number(value))}</dd>
              </div>
            ))}
          </dl>
          <Button
            variant={budget.globalLimit === null ? "default" : "link"}
            onClick={onOpenPlan}
            aria-haspopup="dialog"
            className={cn("mt-2 min-h-11", budget.globalLimit !== null && "gap-1 px-0 text-body underline underline-offset-4")}
          >
            {budget.globalLimit === null ? `Definir tope de ${monthName(period.month).toLowerCase()}` : "Ajustar plan"}
            {budget.globalLimit !== null && <ArrowUpRight aria-hidden />}
          </Button>
        </div>

        <figure className="min-w-0">
          <div
            role={lastIndex >= 0 ? "slider" : undefined}
            tabIndex={lastIndex >= 0 ? 0 : undefined}
            aria-label="Día del período"
            aria-valuemin={1}
            aria-valuemax={lastIndex + 1}
            aria-valuenow={index + 1}
            aria-valuetext={tip}
            onKeyDown={onKeyDown}
            onPointerMove={(event) => lastIndex >= 0 && setPreview(indexAt(event))}
            onPointerDown={(event) => lastIndex >= 0 && setPreview(indexAt(event))}
            onPointerUp={(event) => lastIndex >= 0 && onSelectDay(days[indexAt(event)])}
            onPointerLeave={() => setPreview(null)}
            onPointerCancel={() => setPreview(null)}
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
                <span aria-hidden className="hero-tip absolute top-8 bottom-6 w-0.5 -translate-x-1/2 bg-foreground/45" style={{ left: `${position}%` }} />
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
              {pace > 0 && (
                <span className="absolute inset-x-0 border-t-2 border-dashed border-pace" style={{ bottom: `${height(pace)}%` }} />
              )}
            </div>
            <div aria-hidden className="relative h-6 text-caption leading-6 text-ink-2">
              {days.map((day, i) =>
                i === 0 || (i + 1) % 5 === 0 ? (
                  <span key={day} className="absolute -translate-x-1/2" style={{ left: `${((i + 0.5) / days.length) * 100}%` }}>
                    {Number(day.slice(8, 10))}
                  </span>
                ) : null
              )}
            </div>
          </div>
          <figcaption className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-callout">
            {lastIndex >= 0 && pace > 0 && (
              <Legend mark={<i className="w-3.5 border-t-2 border-dashed border-pace" />} name={closed ? "Ritmo del período" : `Ritmo de ${formatCLP(pace)} al día`}>
                {closed
                  ? `${formatCLP(pace)} al día`
                  : diff === 0
                    ? "Vas justo"
                    : `Vas ${formatCLP(Math.abs(diff))} ${diff > 0 ? "sobre" : "bajo"}`}
              </Legend>
            )}
            {!closed && allowance > 0 && (
              <Legend mark={<i className="size-3 rounded-xs bg-remaining" />} name="Puedes gastar">
                {formatCLP(allowance)} al día
              </Legend>
            )}
          </figcaption>
        </figure>
      </div>
    </section>
  )
}

function Legend({ mark, name, children }: { mark: React.ReactNode; name: string; children: React.ReactNode }) {
  return (
    <span className="grid grid-cols-[auto_auto] items-center gap-x-2">
      {mark}
      <span className="text-ink-2">{name}</span>
      <strong className="col-start-2 text-body whitespace-nowrap">{children}</strong>
    </span>
  )
}
