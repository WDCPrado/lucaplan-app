"use client"

import { ChevronRight } from "lucide-react"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { formatCLP } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import type { LiquidityDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

const row = "flex min-h-11 items-center justify-between gap-4 py-2"

export function NetBalanceButton({
  summary: { netPosition },
  onClick,
}: {
  summary: Pick<LiquidityDTO, "netPosition">
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press -mx-2 mb-3 flex min-h-(--ctl) items-center gap-2 self-start rounded-md px-2 text-left hover:bg-secondary"
    >
      <span className="flex flex-col">
        <span
          className={cn(
            "text-caption",
            netPosition < 0 ? "text-destructive" : "text-ink-3"
          )}
        >
          Saldo neto hoy
        </span>
        <span
          className={cn(
            "text-title font-semibold whitespace-nowrap",
            netPosition < 0 && "text-destructive"
          )}
        >
          {formatCLP(netPosition)}
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4 text-ink-3" />
    </button>
  )
}

export function LiquidityDetailModal({
  open,
  onOpenChange,
  summary,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  summary: LiquidityDTO
}) {
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title="Detalle de cuentas"
    >
      <LiquidityDetail summary={summary} />
    </ResponsiveModal>
  )
}

export function LiquidityDetail({ summary }: { summary: LiquidityDTO }) {
  const { activeCash: cash, overdraftDebt, netPosition: net } = summary
  const { rows } = summary
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <p className="text-callout text-ink-2">Saldo neto hoy</p>
        <p
          className={cn(
            "text-title font-semibold whitespace-nowrap",
            net < 0 && "text-destructive"
          )}
        >
          {formatCLP(net)}
        </p>
        <p className="mt-2 rounded-lg bg-secondary px-4 py-3 text-callout text-ink-2">
          Es el saldo en pesos de tus cuentas corrientes menos el sobregiro
          usado. Los cupos de crédito quedan fuera.
        </p>
      </div>
      <dl className="rounded-lg bg-secondary px-4 py-1">
        <div className={row}>
          <dt className="text-callout text-ink-2">
            Saldo en cuentas corrientes
          </dt>
          <dd className="font-semibold whitespace-nowrap">{formatCLP(cash)}</dd>
        </div>
        <div className={row}>
          <dt className="text-callout text-ink-2">Sobregiro utilizado</dt>
          <dd className="font-semibold whitespace-nowrap">
            {formatCLP(overdraftDebt)}
          </dd>
        </div>
      </dl>
      {rows.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-callout font-semibold text-ink-2">
            Cuentas y líneas en pesos
          </h3>
          <dl className="rounded-lg bg-secondary px-4 py-1">
            {rows.map(
              ({ id, name, activeCash: balance, overdraftDebt: used }) => (
                <div key={id} className={cn(row, "items-start")}>
                  <dt className="min-w-0 truncate text-callout text-ink-2">
                    {name}
                  </dt>
                  <dd className="flex flex-col items-end text-right">
                    {balance !== 0 && (
                      <span
                        className={cn(
                          "font-semibold whitespace-nowrap",
                          balance < 0 && "text-destructive"
                        )}
                      >
                        {formatCLP(balance)}
                      </span>
                    )}
                    {used > 0 && (
                      <span className="text-caption text-ink-3">
                        Línea utilizada {formatCLP(used)}
                      </span>
                    )}
                  </dd>
                </div>
              )
            )}
          </dl>
        </section>
      )}
      <p className="text-caption text-ink-3">
        Los valores corresponden al último saldo registrado en Luca Plan y
        pueden diferir del banco si aún no se concilian.
      </p>
    </div>
  )
}
