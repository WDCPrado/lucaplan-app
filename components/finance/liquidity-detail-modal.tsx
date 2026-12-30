"use client"

import { Info } from "lucide-react"
import { ResponsiveModal, type ModalHero } from "@/components/ui/responsive-modal"
import { formatCLP } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import type { LiquidityDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

const row =
  "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-1.5 text-callout tabular-nums [&>dd]:ml-auto"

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
      aria-haspopup="dialog"
      className="group -mt-2 mb-2 flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 text-callout"
    >
      <span className="text-ink-2">Saldo neto hoy</span>
      <span className="ml-auto inline-flex items-center gap-1.5">
        <span
          className={cn(
            "font-semibold whitespace-nowrap tabular-nums",
            netPosition < 0 && "text-destructive"
          )}
        >
          {formatCLP(netPosition)}
        </span>
        <Info
          aria-hidden
          className="size-4 text-ink-3 group-hover:text-primary"
        />
      </span>
    </button>
  )
}

export function liquidityHero(summary: LiquidityDTO): ModalHero {
  return {
    label: "Saldo neto hoy",
    amount: formatCLP(summary.netPosition),
    tone: summary.netPosition < 0 ? "alert" : "remaining",
  }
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
      hero={liquidityHero(summary)}
      className="sm:max-w-md"
    >
      <LiquidityDetail summary={summary} />
    </ResponsiveModal>
  )
}

export function LiquidityDetail({ summary }: { summary: LiquidityDTO }) {
  const { activeCash: cash, overdraftDebt, thirdPartyFunds, unreflectedDeposits, ownCash, rows } = summary
  return (
    <div className="@container flex flex-col gap-4">
      <dl>
        <div className={row}>
          <dt className="text-callout text-ink-2">Cuentas corrientes</dt>
          <dd className="font-semibold whitespace-nowrap">{formatCLP(cash + unreflectedDeposits)}</dd>
        </div>
        {(thirdPartyFunds > 0 || unreflectedDeposits > 0) && (
          <>
            {unreflectedDeposits > 0 && (
              <div className={row}>
                <dt className="pl-3 text-callout text-ink-3">De eso, por confirmar con la cartola</dt>
                <dd className="font-semibold whitespace-nowrap">{formatCLP(unreflectedDeposits)}</dd>
              </div>
            )}
            <div className={row}>
              <dt className="text-callout text-ink-2">Reservado para terceros</dt>
              <dd className="font-semibold whitespace-nowrap">{formatCLP(-thirdPartyFunds || 0)}</dd>
            </div>
            <div className={row}>
              <dt className="text-callout font-semibold">Caja propia</dt>
              <dd className={cn("font-semibold whitespace-nowrap", ownCash < 0 && "text-destructive")}>
                {formatCLP(ownCash)}
              </dd>
            </div>
          </>
        )}
        <div className={row}>
          <dt className="text-callout text-ink-2">Sobregiro utilizado</dt>
          <dd className="font-semibold whitespace-nowrap">
            {formatCLP(-overdraftDebt || 0)}
          </dd>
        </div>
      </dl>
      {rows.length > 0 && (
        <section className="flex flex-col gap-1 border-t border-border pt-4">
          <h3 className="text-body font-semibold">Por cuenta</h3>
          <dl>
            {rows.map(
              ({ id, name, inBank: balance, overdraftDebt: used, thirdPartyFunds: reserved }) => (
                <div key={id} className={row}>
                  <dt className="min-w-0 wrap-anywhere text-ink-2">{name}</dt>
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
                    {reserved > 0 && (
                      <span className="text-callout text-ink-2">
                        De terceros{" "}
                        <strong className="font-semibold whitespace-nowrap text-foreground">
                          {formatCLP(reserved)}
                        </strong>
                      </span>
                    )}
                    {used > 0 && (
                      <span className="text-callout text-ink-2">
                        Línea utilizada{" "}
                        <strong className="font-semibold whitespace-nowrap text-foreground">
                          {formatCLP(used)}
                        </strong>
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
        Últimos saldos en pesos, sin cupos de crédito. Pueden variar al
        conciliar.
      </p>
    </div>
  )
}
