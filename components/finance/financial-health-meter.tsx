import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { ProgressBar } from "./blocks"
import { formatCLP } from "@/lib/finance-format"
import { closingDeficit } from "@/arch/v1/domain/finance/budget-period.domain"
import { spendingColors } from "@/lib/spending-colors"
import { IncomeProgress } from "./income-sources/income-progress"
import type { BudgetViewDTO, SpendableDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

export type PlanInput = {
  income: number
  incomeProgress?: BudgetViewDTO["incomeProgress"]
  spent: number
  committed: number
  reimbursementAdjustment?: number
  exchangeRateUnavailable?: boolean // sin dólar observado: lo en USD no entra en las cifras
  spendable: SpendableDTO // titular: lo menor entre el margen y lo planificado que queda (servidor)
}

// El disponible llega del servidor. Solo el déficit confirmado pasa al período siguiente.
export function PlanSummary({
  income,
  incomeProgress,
  spent,
  committed,
  reimbursementAdjustment,
  exchangeRateUnavailable = false,
  spendable,
  subtitle,
  closed = false,
  limit = null,
}: PlanInput & {
  subtitle?: ReactNode
  closed?: boolean
  limit?: number | null
}) {
  const remaining = closed ? -closingDeficit({ income, spent, reimbursementAdjustment }) : spendable.amount
  const amount = formatCLP(Math.abs(remaining))
  const sameIncome = incomeProgress && incomeProgress.received === income &&
    incomeProgress.expected === income && incomeProgress.pending === 0
  const label = closed
    ? "Déficit para arrastrar"
    : remaining < 0
      ? "Exceso del plan"
      : "Disponible del plan"

  return (
    <div
      className="@container flex min-w-0 flex-col gap-5"
      role="group"
      aria-label="Resumen del plan"
    >
      <div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-callout text-ink-2">
          <span
            className={cn("font-semibold", remaining < 0 ? "text-destructive" : "text-primary")}
          >
            {label}
          </span>
          {subtitle && <span className="text-caption text-ink-3">{subtitle}</span>}
        </div>
        <p
          className={cn(
            "mt-1 text-display leading-none font-semibold tracking-[-0.04em] whitespace-nowrap",
            remaining < 0 ? "text-destructive" : "text-foreground"
          )}
          // El mismo resumen cabe en Inicio y en la hoja del plan, incluso con montos largos.
          style={{
            fontSize: `min(calc(var(--fs-display) * 1.2), 16cqi, ${150 / amount.length}cqi)`,
          }}
        >
          {amount}
        </p>
        <span className="sr-only">
          {closed
            ? "Solo los gastos confirmados que superaron los ingresos."
            : spendable.limitedBy === "margin"
              ? "Según el margen de tus ingresos después de gastos y compromisos."
              : "Según lo que queda de los topes de tus categorías."}
        </span>
        {!closed && spendable.limitedBy === "plan" && spendable.margin > remaining && (
          <p className="mt-2 text-caption text-ink-2">
            Margen del período {formatCLP(spendable.margin)}
          </p>
        )}
        {exchangeRateUnavailable && (
          <p className="mt-2 text-caption text-ink-2">
            USD excluidos por falta de tipo de cambio.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-3">
        {limit !== null && (
          <ProgressBar
            spending
            value={spent}
            committed={closed ? 0 : committed}
            max={limit}
            label={closed ? "Gastado del tope de gasto" : "Gastado y comprometido del tope de gasto"}
            className="h-1.5 rounded-none [&>i]:rounded-none [&>i]:transition-none"
          />
        )}
        <dl className="flex flex-wrap justify-between gap-x-2 gap-y-2">
          <div>
            <dt className="flex items-center gap-1.5 text-caption text-ink-2">
              {limit !== null && (
                <span
                  aria-hidden
                  className={cn(
                    "size-2",
                    spendingColors(spent, limit).bar
                  )}
                />
              )}
              Gastado
            </dt>
            <dd className="text-body font-semibold tracking-tight whitespace-nowrap @sm:text-title">
              {formatCLP(spent)}
            </dd>
          </div>
          <div className="text-right">
            <dt className="flex items-center justify-end gap-1.5 text-caption text-ink-2">
              {closed ? "Por conciliar" : "Comprometido"}
              {!closed && limit !== null && (
                <span
                  aria-hidden
                  className="size-2 bg-committed"
                />
              )}
            </dt>
            <dd className="text-body font-semibold tracking-tight whitespace-nowrap @sm:text-title">
              {formatCLP(committed)}
            </dd>
          </div>
          {limit !== null && (
            <div className="text-right">
              <dt className="text-caption text-ink-2">Tope</dt>
              <dd className="text-body font-semibold tracking-tight whitespace-nowrap @sm:text-title">
                {formatCLP(limit)}
              </dd>
            </div>
          )}
        </dl>
      </div>
      {incomeProgress && !sameIncome ? (
        <details className="group -my-1 min-w-0">
          <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 text-callout [&::-webkit-details-marker]:hidden">
            <span className="text-ink-2">Ingresos del plan</span>
            <span className="ml-auto font-semibold whitespace-nowrap">{formatCLP(income)}</span>
            <ChevronDown aria-hidden className="size-4 text-ink-3 group-open:rotate-180" />
          </summary>
          <IncomeProgress progress={incomeProgress} closed={closed} />
        </details>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-3 text-callout">
          <span className="text-ink-2">{incomeProgress ? "Ingresos del plan" : "Ingresos"}</span>
          <span className="font-semibold whitespace-nowrap">{formatCLP(income)}</span>
          {incomeProgress && (
            <div className="sr-only">
              <IncomeProgress progress={incomeProgress} closed={closed} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
