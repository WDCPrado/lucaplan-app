"use client"

import type { ReactNode } from "react"
import { Pencil } from "lucide-react"

import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { MovementRow } from "./movement-row"
import { ProgressBar, statusTone } from "./blocks"
import { cn } from "@/lib/utils"
import { formatCLP } from "@/lib/finance-format"
import type {
  CategoryDTO,
  TransactionDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

export function categoryAmounts(
  category: Pick<CategoryDTO, "available" | "free" | "committed">,
  closed: boolean
) {
  return closed
    ? { free: category.available, reserved: 0 }
    : { free: category.free, reserved: category.committed }
}

export function CategoryDetailSheet({
  closed,
  children,
  category,
  transactions,
  onOpenChange,
  onEdit,
  onOpenTx,
}: {
  closed: boolean
  children?: ReactNode
  category: CategoryDTO | null
  transactions: TransactionDTO[]
  onOpenChange: (open: boolean) => void
  onEdit: (category: CategoryDTO) => void
  onOpenTx?: (transaction: TransactionDTO) => void
}) {
  const amounts = category && categoryAmounts(category, closed)
  const txs = category
    ? transactions.filter((tx) => tx.categoryId === category.id)
    : []
  // En el plan sin tope es tope $0 (como en la fila del Inicio): lo usado llena la barra.
  const capped = !!category && (category.limit > 0 || category.inPlan)
  return (
    <ResponsiveModal
      open={category !== null}
      onOpenChange={onOpenChange}
      title={category?.name ?? "Categoría"}
      hero={
        category && amounts
          ? {
              label:
                category.type === "income"
                  ? "Recibido en el período"
                  : !capped
                    ? "Gastado en el período"
                    : category.available < 0
                      ? "Te pasaste por"
                      : amounts.free < 0
                        ? "Te faltarían"
                        : closed
                          ? "Quedaron"
                          : "Te quedan",
              amount: formatCLP(
                category.type === "income" || !capped
                  ? category.used
                  : Math.abs(category.available < 0 ? category.available : amounts.free)
              ),
              tone:
                category.type === "income" || !capped
                  ? "plain"
                  : category.available < 0
                    ? "alert"
                    : amounts.free < 0
                      ? "warn"
                      : statusTone(category.status) === "default"
                        ? "remaining"
                        : "warn",
              note:
                category.type === "income"
                  ? undefined
                  : !capped
                    ? "Sin tope definido"
                    : category.available >= 0 && amounts.free < 0
                      ? "para cubrir lo comprometido"
                      : undefined,
              children: category.type !== "income" && capped && (
                <ProgressBar
                  spending
                  value={category.used}
                  committed={amounts.reserved}
                  max={category.limit}
                  label={closed ? `${formatCLP(category.used)} gastados de ${formatCLP(category.limit)} al cierre.` : `Uso del presupuesto: ${formatCLP(category.used)} gastados y ${formatCLP(category.committed)} comprometidos de ${formatCLP(category.limit)}.`}
                />
              ),
            }
          : undefined
      }
      primary={
        category
          ? {
              label: "Editar categoría",
              plain: true,
              icon: Pencil,
              onClick: () => onEdit(category),
            }
          : undefined
      }
    >
      {category && amounts && (
        <div className="flex flex-col gap-6">
          {category.type !== "income" && (
            <section className="flex flex-col gap-2">
              <dl className="tabular-nums">
                {[
                  ["Tope", category.limit],
                  [closed ? "Por conciliar" : "Comprometido", category.committed],
                  ["Gastado", category.used],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="flex min-h-11 items-center justify-between gap-4 py-2"
                  >
                    <dt
                      className={cn(
                        "text-callout",
                        label === "Comprometido"
                          ? "text-committed"
                          : label === "Gastado" && capped
                            ? category.used > category.limit && "text-destructive"
                            : "text-ink-2"
                      )}
                    >
                      {label}
                    </dt>
                    <dd
                      className={cn(
                        "font-semibold whitespace-nowrap",
                        label === "Comprometido"
                          ? "text-committed"
                          : label === "Gastado" && capped
                            ? category.used > category.limit && "text-destructive"
                            : undefined
                      )}
                    >
                      {formatCLP(value as number)}
                    </dd>
                  </div>
                ))}
              </dl>
              {category.committed > 0 && (
                <p className="text-caption text-ink-3">
                  {closed
                    ? "Los pagos pendientes no se descuentan del cierre."
                    : "El tramo naranjo reserva los pagos que faltan de recurrentes y cuotas."}
                </p>
              )}
            </section>
          )}
          <section className="flex flex-col gap-2 pb-6">
            <h3 className="flex items-baseline gap-2 text-callout font-semibold text-ink-2">
              Movimientos del período
              <span className="text-caption font-normal text-ink-3">
                {txs.length}
              </span>
            </h3>
            {txs.length === 0 ? (
              <p className="py-2 text-callout text-ink-2">
                Todavía no hay movimientos en esta categoría.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {txs.map((tx) => (
                  <MovementRow
                    key={tx.id}
                    tx={tx}
                    onOpen={onOpenTx}
                    className="-mx-3 w-[calc(100%+1.5rem)]"
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      {children}
    </ResponsiveModal>
  )
}
