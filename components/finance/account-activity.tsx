"use client"

import { useState } from "react"
import { accountCharges, chargeGroupOf, isCharge } from "@/lib/account-charges"
import { formatCLP, formatDateHeader } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import type { TransactionDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { IconTile } from "./blocks"
import { CategoryIcon } from "./category-icons"
import { MovementRow } from "./movement-row"

export function AccountActivity({
  accountId,
  transactions,
  periodName,
  onOpenTx,
}: {
  accountId: string
  transactions: TransactionDTO[]
  periodName: string
  onOpenTx?: (tx: TransactionDTO) => void
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const { total, unconverted, groups } = accountCharges(transactions, accountId)
  const group = groups.find((g) => g.id === picked)
  const rows = transactions
    .filter(
      (tx) =>
        tx.accountId === accountId &&
        tx.status === "confirmed" &&
        (!group || (isCharge(tx) && chargeGroupOf(tx) === group.id))
    )
    .sort((a, b) => b.date.localeCompare(a.date))
  const days = [...new Set(rows.map((tx) => tx.date.slice(0, 10)))]

  if (rows.length === 0)
    return (
      <p className="text-callout text-ink-2">
        Sin movimientos en {periodName}. Los próximos avisos de tu banco aparecerán aquí.
      </p>
    )

  return (
    <div className="min-w-0">
      {groups.length > 0 && (
        <>
          <p className="text-callout text-ink-2">{group ? group.name : `Cargos de ${periodName}`}</p>
          <p aria-live="polite" className="font-heading text-[1.875rem] leading-9 font-semibold tracking-tight">
            {formatCLP(group ? group.amount : total)}
          </p>
          {unconverted > 0 && (
            <p className="mt-1 text-caption text-ink-2">
              Sin contar {unconverted} {unconverted === 1 ? "cargo" : "cargos"} en otra moneda sin equivalente en pesos.
            </p>
          )}
          <div aria-hidden className="mx-0.5 mt-3 flex h-3 gap-0.5">
            {groups.map((g) => (
              <i
                key={g.id}
                className="min-w-1 -skew-x-[14deg] transition-opacity duration-200 motion-reduce:transition-none"
                style={{
                  flex: g.amount,
                  backgroundColor: g.color ?? "var(--ink-3)",
                  opacity: group && g !== group ? 0.2 : 1,
                }}
              />
            ))}
          </div>
          <div
            role="group"
            aria-label="Filtrar por categoría"
            className="scrollbar-none -mx-(--pad-sheet) mt-3 flex gap-2 overflow-x-auto px-(--pad-sheet) py-1"
          >
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                aria-pressed={g === group}
                onClick={() => setPicked(g === group ? null : g.id)}
                className="press flex min-h-13 shrink-0 items-center gap-2.5 rounded-md bg-secondary px-3.5 text-left aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              >
                <IconTile color={g.color ?? undefined}>
                  <CategoryIcon icon={g.icon} size={18} />
                </IconTile>
                <span className="text-callout font-semibold">
                  {g.name}
                  <span className={cn("block text-caption font-normal", g !== group && "text-ink-2")}>
                    {formatCLP(g.amount)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="mt-4 flex min-h-56 flex-col gap-4">
        {days.map((day) => (
          <div key={day}>
            <h3 className="text-callout font-semibold text-ink-2">{formatDateHeader(day)}</h3>
            {rows
              .filter((tx) => tx.date.startsWith(day))
              .map((tx) => (
                <MovementRow
                  key={tx.id}
                  tx={tx}
                  onOpen={onOpenTx}
                  className="-mx-3 w-[calc(100%+1.5rem)] rounded-none"
                />
              ))}
          </div>
        ))}
      </div>
    </div>
  )
}
