import type { BudgetViewDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { formatMoney } from "@/lib/finance-format"
import type { IncomeSourceDTO } from "./http"

type Progress = NonNullable<BudgetViewDTO["incomeProgress"]>

function IncomeAmounts({
  progress,
  closed,
  currency = "CLP",
}: {
  progress: Progress
  closed: boolean
  currency?: IncomeSourceDTO["currency"]
}) {
  return (
    <span className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-caption text-ink-2">
      <span>
        Recibido{" "}
        <span className="block text-callout font-semibold whitespace-nowrap text-success">
          {formatMoney(progress.received, currency)}
        </span>
      </span>
      <span>
        Esperado{" "}
        <span className="block text-callout whitespace-nowrap">
          {formatMoney(progress.expected, currency)}
        </span>
      </span>
      <span>
        {closed ? "Sin recibir" : "Pendiente"}{" "}
        <span className="block text-callout whitespace-nowrap">
          {formatMoney(progress.pending, currency)}
        </span>
      </span>
    </span>
  )
}

export function IncomeProgress({ progress, closed }: { progress: Progress; closed: boolean }) {
  return (
    <div className="space-y-1">
      <IncomeAmounts progress={progress} closed={closed} />
      {progress.pending > 0 && (
        <p className="text-caption text-ink-3">
          {closed
            ? "Al cierre solo cuenta lo recibido."
            : "El plan incluye lo pendiente de cada ingreso programado."}
        </p>
      )}
    </div>
  )
}

export function SourceStatus({
  period,
  currency,
  closed,
}: Pick<IncomeSourceDTO, "period" | "currency"> & { closed: boolean }) {
  if (period.status === "none") {
    return <span className="block text-callout text-ink-2">Sin ingreso este período</span>
  }
  const label = {
    partial: "Abono parcial",
    received: "Completo",
    pending: "Sin depósitos",
  }[period.status]
  return (
    <span className="mt-1 block">
      <span className="mb-1 block text-callout text-ink-2">{label}</span>
      <IncomeAmounts progress={period} currency={currency} closed={closed} />
    </span>
  )
}
