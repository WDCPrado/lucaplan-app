import type { ReactNode } from "react"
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
  const label = closed
    ? "Déficit para arrastrar"
    : remaining < 0
      ? "Exceso del plan"
      : "Disponible del plan"

  return (
    <div
      className="@container flex min-w-0 flex-1 flex-col gap-5"
      role="group"
      aria-label="Resumen del plan"
    >
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-callout text-ink-2">
          <span
            className={cn("font-semibold", remaining < 0 && "text-destructive")}
          >
            {label}
          </span>
          {subtitle && <span className="text-caption">{subtitle}</span>}
        </div>
        <p
          className={cn(
            "mt-1 font-semibold whitespace-nowrap",
            closed ? "text-title" : "text-display",
            remaining < 0 ? "text-destructive" : "text-foreground"
          )}
          // Acota el tamaño por los caracteres del monto y el ancho real de la tarjeta.
          style={
            closed
              ? undefined
              : {
                  fontSize: `min(var(--fs-display), ${150 / amount.length}cqi)`,
                }
          }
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
          <p className="mt-1 text-caption text-ink-2">
            Margen del período {formatCLP(spendable.margin)} ·{" "}
            {remaining < 0
              ? "El gasto y los compromisos superan los topes de tus categorías."
              : "Los topes de tus categorías limitan el disponible."}
          </p>
        )}
        {exchangeRateUnavailable && (
          <p className="mt-1 text-caption text-ink-2">
            USD excluidos por falta de tipo de cambio.
          </p>
        )}
      </div>
      <div className="mt-auto flex flex-col gap-3">
        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-callout text-ink-2">
          <span>
            {incomeProgress ? "Ingresos del plan" : "Ingresos"}{" "}
            <span className="whitespace-nowrap">{formatCLP(income)}</span>
          </span>
          {limit !== null && (
            <span>
              Tope <span className="whitespace-nowrap">{formatCLP(limit)}</span>
            </span>
          )}
        </div>
        {incomeProgress && <IncomeProgress progress={incomeProgress} closed={closed} />}
        {limit !== null && (
          <ProgressBar
            spending
            value={spent}
            committed={closed ? 0 : committed}
            max={limit}
            label={closed ? "Gastado del tope de gasto" : "Gastado y comprometido del tope de gasto"}
            className="h-2.5"
          />
        )}
        <dl className="flex flex-wrap justify-between gap-3">
          <div>
            <dt className="flex items-center gap-1.5 text-callout text-ink-2">
              {limit !== null && (
                <span
                  aria-hidden
                  className={cn(
                    "size-2 rounded-full",
                    spendingColors(spent, limit).bar
                  )}
                />
              )}
              Gastado
            </dt>
            <dd className="text-body font-semibold whitespace-nowrap">
              {formatCLP(spent)}
            </dd>
          </div>
          <div className="text-right">
            <dt className="flex items-center justify-end gap-1.5 text-callout text-ink-2">
              {closed ? "Por conciliar" : "Comprometido"}
              {!closed && limit !== null && (
                <span
                  aria-hidden
                  className="size-2 rounded-full bg-committed"
                />
              )}
            </dt>
            <dd className="text-body font-semibold whitespace-nowrap">
              {formatCLP(committed)}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  )
}
