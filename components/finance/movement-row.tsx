import type { TransactionDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import { formatCLP, formatMoney, movementTitle } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import { IconTile } from "./blocks"
import { CategoryIcon } from "./category-icons"

// Fila de movimiento: cuadro de categoría de 36, descripción en
// semibold, debajo la categoría y sus etiquetas de estado, y el monto con signo a la derecha en
// columna tabular. La fecha va en el encabezado del grupo, no aquí.
//
// El cuadro es un botón APARTE del resto de la fila (con `onOpenCategory`): tocarlo abre la
// categoría del movimiento, tocar el resto abre el movimiento. Por eso el contenedor es un div —
// no se pueden anidar botones. Sin `onOpenCategory` el cuadro no es interactivo (misma UI).
//
// No sangra por sí sola: dentro de una tarjeta, quien la usa le pasa `-mx-3 w-[calc(100%+1.5rem)]`
// para que el cuadro quede a ras del contenido de la tarjeta.
export function MovementRow({
  tx,
  onOpen,
  onOpenCategory,
  showRemaining = false,
  className,
}: {
  tx: TransactionDTO
  onOpen?: (tx: TransactionDTO) => void
  onOpenCategory?: (categoryId: string) => void
  showRemaining?: boolean
  className?: string // estilo de la fila según la lista que la contiene
}) {
  const Body = onOpen ? "button" : "div"
  const income = tx.direction === "credit"
  const pending = tx.status === "pending"
  const status =
    tx.installmentForecast && pending
      ? "Cuota por cobrar"
      : tx.recurringTemplateId && pending
        ? "Recurrente por cobrar"
        : pending
          ? "Pendiente"
          : null
  const details = [
    !pending && tx.recurringTemplateId && "Recurrente",
    !pending && tx.installmentItemId && "Cuota",
    !!tx.reimbursementCount && "Con reembolso",
    tx.isInternal && "Ajuste de saldo",
  ].filter((label): label is string => typeof label === "string" && label.length > 0)

  const tile = (
    <IconTile color={tx.categoryColor ?? undefined}>
      <CategoryIcon icon={tx.categoryIcon} size={18} />
    </IconTile>
  )

  return (
    <div
      className={cn(
        "flex w-full items-center gap-2 pr-3 pl-2 text-left transition-colors hover:bg-secondary",
        className
      )}
    >
      {onOpenCategory && tx.categoryId ? (
        <button
          type="button"
          onClick={() => onOpenCategory(tx.categoryId!)}
          aria-label={`Ver categoría ${tx.categoryName ?? ""}`.trim()}
          className="press grid h-12 w-11 shrink-0 place-items-center hover:bg-surface-3"
        >
          {tile}
        </button>
      ) : (
        <span className="grid h-12 w-11 shrink-0 place-items-center">
          {tile}
        </span>
      )}
      <Body
        {...(onOpen && { type: "button" as const, onClick: () => onOpen(tx) })}
        className={cn(onOpen && "press", "flex min-h-14 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-left")}
      >
        <span className="flex min-w-0 grow basis-24 flex-col gap-1">
          <span className="truncate font-semibold">{movementTitle(tx.description)}</span>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-caption text-ink-2">
            <span className="min-w-0 truncate">
              {tx.categoryName ?? "Sin categoría"}
            </span>
            {status && <span className="text-committed">{status}</span>}
            {details.map((detail) => (
              <span key={detail} className="text-ink-3">{detail}</span>
            ))}
            {tx.remaining != null &&
              (tx.categoryLimit ?? 0) > 0 &&
              (tx.remaining < 0 || showRemaining) && (
                <span className="text-ink-3">
                  {tx.remaining < 0
                    ? `${formatCLP(-tx.remaining)} sobre el tope`
                    : `Quedan ${formatCLP(tx.remaining)}`}
                </span>
              )}
          </span>
        </span>
        <span className="tabular ml-auto flex min-w-0 flex-col items-end text-right wrap-anywhere">
          <span className={cn("font-semibold", income && "text-success")}>
            {income ? "+" : "−"}
            {tx.currency === "CLP"
              ? formatCLP(Math.abs(tx.amount))
              : formatMoney(Math.abs(tx.amount), tx.currency as CurrencyCode)}
          </span>
          {/* Moneda extranjera: equivalente CLP estimado (dólar del día) usado en los cálculos. */}
          {tx.amountClp != null && (
            <span className="text-caption text-ink-3">
              ≈ {formatCLP(Math.abs(tx.amountClp))}
            </span>
          )}
        </span>
      </Body>
    </div>
  )
}
