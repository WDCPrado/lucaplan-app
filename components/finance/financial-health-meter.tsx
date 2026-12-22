import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { ProgressBar } from "./blocks"
import { formatCLP } from "@/lib/finance-format"
import { spendingColors } from "@/lib/spending-colors"
import type { SpendableDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

export type PlanInput = {
  income: number
  spent: number
  committed: number
  exchangeRateUnavailable?: boolean // sin dólar observado: lo en USD no entra en las cifras
  spendable: SpendableDTO // titular: lo menor entre el margen y lo planificado que queda (servidor)
}

// El disponible llega del servidor. Al cierre mostramos el margen real.
export function PlanSummary({
  income,
  spent,
  committed,
  exchangeRateUnavailable = false,
  spendable,
  subtitle,
  closed = false,
  limit = null,
}: PlanInput & {
  subtitle?: ReactNode
  closed?: boolean // período que no es el en curso: compacto, la cifra grande es la línea de cierre
  limit?: number | null
}) {
  const remaining = closed ? spendable.margin : spendable.amount
  const amount = formatCLP(Math.abs(remaining))
  const label = closed
    ? remaining < 0
      ? "Faltó para el plan"
      : "Sobró del plan"
    : remaining < 0
      ? "Exceso del plan"
      : "Disponible para gastar"

  return (
    <div
      className="@container flex min-w-0 flex-1 flex-col gap-5"
      role="group"
      aria-label="Resumen del plan"
    >
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-callout text-ink-2">
          <span>{label}</span>
          {subtitle && (
            <span className="text-caption text-ink-3">{subtitle}</span>
          )}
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
            ? "Ingresos menos gastos y compromisos."
            : "El menor entre el margen de tus ingresos y lo disponible en tus categorías."}
        </span>
        {exchangeRateUnavailable && (
          <p className="mt-1 text-caption text-ink-2">
            USD excluidos por falta de tipo de cambio.
          </p>
        )}
      </div>
      <div className="mt-auto flex flex-col gap-3">
        {limit !== null && (
          <ProgressBar
            spending
            value={spent}
            committed={committed}
            max={limit}
            label="Gastado y comprometido del tope de gasto"
            className="h-2"
          />
        )}
        <dl className="flex flex-wrap justify-between gap-x-3 gap-y-2">
          <PlanStat
            label="Gastado"
            value={spent}
            dot={limit !== null ? spendingColors(spent, limit).bar : undefined}
          />
          <PlanStat
            label="Comprometido"
            value={committed}
            dot={limit !== null ? "bg-committed" : undefined}
          />
          {limit !== null && <PlanStat label="Tope" value={limit} />}
        </dl>
        <p className="text-callout text-ink-2">
          Ingresos del mes:{" "}
          <span className="whitespace-nowrap">{formatCLP(income)}</span>
        </p>
      </div>
    </div>
  )
}

function PlanStat({
  label,
  value,
  dot,
}: {
  label: string
  value: number
  dot?: string
}) {
  return (
    <div className="last:text-right">
      <dt className="flex items-center gap-1.5 text-caption whitespace-nowrap text-ink-3">
        {dot && <span aria-hidden className={cn("size-2 rounded-full", dot)} />}
        {label}
      </dt>
      <dd className="text-callout font-semibold whitespace-nowrap">
        {formatCLP(value)}
      </dd>
    </div>
  )
}
