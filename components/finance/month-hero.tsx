"use client"

import { useState } from "react"
import { ArrowUpRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatCLP, monthName } from "@/lib/finance-format"
import { monthBars } from "@/lib/month-bars"
import { closedPeriodLine } from "@/lib/period-status"
import { closingDeficit } from "@/arch/v1/domain/finance/budget-period.domain"
import type { BudgetViewDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { DayBars, Legend } from "./day-bars"
import { shortDate } from "./month-status"
import { ProgressBar } from "./blocks"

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
  const past = index >= 0 && (closed ? preview !== null : index < lastIndex)
  const figure = past ? bars[index].amount : closed ? budget.spent : spendable.amount
  const amount = formatCLP(Math.abs(figure))
  const deficit = closed ? closingDeficit(budget) : 0
  const measured = spendable.limitedBy === "plan" ? budget.allocated : budget.income
  const showsMeasured = !closed && budget.globalLimit !== null && measured !== budget.globalLimit

  const label = past
    ? figure < 0 ? "Te devolvieron" : "Gastaste"
    : closed
      ? "Gastaste"
      : status === "future"
        ? figure < 0 ? "Te faltarían" : "Tendrás"
        : figure < 0 ? "Te pasaste por" : "Te quedan"
  const tail = past
    ? `el ${shortDate(days[index])}, dentro del ritmo`
    : closed || status === "future"
      ? `en ${monthName(period.month).toLowerCase()}`
      : figure < 0
        ? `y quedan ${plural(daysLeft)}`
        : `para gastar en ${plural(daysLeft)}`

  const isToday = status === "current" && index === lastIndex
  const dayName = index >= 0 ? (isToday ? "Hoy" : shortDate(days[index])) : ""
  const spentThatDay = index >= 0 ? bars[index].amount : 0
  const tip = `${dayName}: ${spentThatDay !== 0 ? formatCLP(spentThatDay) : "nada dentro del ritmo"}`

  return (
    <section aria-labelledby="plan-title" className="cobalt bg-background text-foreground">
      <div className="@container/hero mx-auto grid w-full max-w-(--page-max) grid-cols-1 items-end gap-x-[5%] gap-y-5 px-4 pt-3 pb-5 md:px-8 md:pt-6 md:pb-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="@container relative min-w-0">
          <h2 id="plan-title" className="text-[clamp(1.375rem,6.9vw,1.625rem)] md:text-[clamp(1.625rem,3.2vw,2.75rem)] leading-[1.08] font-semibold tracking-[-0.03em]">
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
          {budget.globalLimit !== null && (
            <Button
              variant="link"
              onClick={onOpenPlan}
              aria-haspopup="dialog"
              className="absolute -top-1.5 right-0 min-h-11 gap-1 px-0 text-body underline underline-offset-4 md:top-0"
            >
              Ajustar plan
              <ArrowUpRight aria-hidden />
            </Button>
          )}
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
          {!closed && !showsMeasured && spendable.limitedBy === "plan" && spendable.margin > Math.max(0, spendable.amount) && (
            <p className="mt-3 text-callout text-ink-2">
              Tus ingresos dejan un margen de {formatCLP(spendable.margin)}
            </p>
          )}
          {showsMeasured && (
            <p className="mt-3 text-callout text-ink-2">
              {spendable.limitedBy === "plan" ? "Tus topes por categoría" : "Tus ingresos"} suman{" "}
              <strong className="whitespace-nowrap text-foreground">{formatCLP(measured)}</strong>
            </p>
          )}
          {budget.exchangeRateUnavailable && (
            <p className="mt-2 text-callout text-ink-2">USD excluidos por falta de tipo de cambio.</p>
          )}
          {budget.globalLimit !== null && (
            <ProgressBar
              spending
              value={budget.spent}
              committed={closed ? 0 : budget.committed}
              max={budget.globalLimit}
              label={`Gastado ${formatCLP(budget.spent)} y ${closed ? "por conciliar" : "comprometido"} ${formatCLP(budget.committed)} de un tope de ${formatCLP(budget.globalLimit)}`}
              className="mt-5 max-w-md"
            />
          )}
          <dl className="mt-3 flex max-w-md flex-wrap justify-between gap-x-2 gap-y-2 @min-[20rem]:gap-x-4">
            {[
              ["Gastado", budget.spent],
              [closed ? "Por conciliar" : "Comprometido", budget.committed],
              ...(budget.globalLimit !== null ? [["Tope", budget.globalLimit]] : []),
            ].map(([name, value]) => (
              <div key={name}>
                <dt className="text-callout text-ink-2">{name}</dt>
                <dd className="text-callout font-semibold whitespace-nowrap @min-[20rem]:text-title">{formatCLP(Number(value))}</dd>
              </div>
            ))}
          </dl>
          {budget.globalLimit === null && (
            <Button onClick={onOpenPlan} aria-haspopup="dialog" className="mt-2 min-h-11">
              Definir tope de {monthName(period.month).toLowerCase()}
            </Button>
          )}
        </div>

        <figure className="min-w-0">
          <DayBars
            days={days}
            bars={bars}
            top={top}
            pace={pace}
            index={index}
            lastIndex={lastIndex}
            tip={tip}
            label="Día del período"
            onPreview={setPreview}
            onSelect={(i) => onSelectDay(days[i])}
          />
          <figcaption className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-2 text-callout">
            {lastIndex >= 0 && pace > 0 && (
              <Legend mark={<i className="w-3.5 border-t-2 border-dashed border-pace" />} name={closed ? "Ritmo del período" : "Contra tu ritmo"}>
                {closed
                  ? `${formatCLP(pace)} al día`
                  : diff === 0
                    ? "Vas justo"
                    : `Vas ${formatCLP(Math.abs(diff))} ${diff > 0 ? "sobre" : "bajo"}`}
              </Legend>
            )}
            {!closed && allowance > 0 && (
              <Legend mark={<i className="size-3 rounded-xs bg-remaining" />} name="Puedes gastar" className="ml-auto">
                <span className="text-remaining">{formatCLP(allowance)} al día</span>
              </Legend>
            )}
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
