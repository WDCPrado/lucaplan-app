"use client"

import { useRef, useState } from "react"
import { SearchInput } from "@/components/ui/search-input"

import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { formatCLP, formatDateHeader, formatMoney } from "@/lib/finance-format"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import type { RecurringCandidateDTO, RecurringDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { Chip } from "./transaction-modal"

// Filtros del pedido de candidatos. La categoría no es filtro: el backend siempre trae solo los
// cargos de la categoría de la recurrente.
export type CandidateFilters = { q: string; days: number }

const DAY_PRESETS = [5, 10, 15, 20]
const MAX_DAYS = 365

// Monto con signo como en MovementRow: hay plantillas de ingreso.
function signedAmount(tx: RecurringCandidateDTO): string {
  const abs = Math.abs(tx.amount)
  return (
    (tx.direction === "credit" ? "+" : "−") +
    (tx.currency === "CLP"
      ? formatCLP(abs)
      : formatMoney(abs, tx.currency as CurrencyCode))
  )
}

/**
 * Elige un movimiento YA EXISTENTE como el cobro del período en curso de una recurrente: el cargo
 * a veces llega antes o después de su fecha y no se engancha solo. No hace fetch ni muta: quien lo
 * abre carga los candidatos (con los filtros que se le devuelven) y hace el PATCH cuando se confirma
 * la fila elegida.
 *
 * `items`: null = cargando, "error" = falló la carga.
 */
export function RecurringLinkPicker({
  template,
  open,
  onOpenChange,
  items,
  filters,
  onFiltersChange,
  busy,
  onPick,
  onRetry,
}: {
  template: RecurringDTO
  open: boolean
  onOpenChange: (o: boolean) => void
  items: RecurringCandidateDTO[] | null | "error"
  filters: CandidateFilters
  // debounce: el cambio viene de algo que se escribe y espera a que se deje de escribir.
  onFiltersChange: (f: CandidateFilters, debounce?: boolean) => void
  busy: boolean
  onPick: (tx: RecurringCandidateDTO) => void
  onRetry: () => void
}) {
  // Fila tocada, esperando confirmación: vincular no se deshace desde aquí.
  const selectedRow = useRef<HTMLButtonElement>(null)
  const [pending, setPending] = useState<RecurringCandidateDTO | null>(null)
  // Texto del campo de días propio; null = se usa uno de los atajos. Solo un valor en rango
  // llega a los filtros: mientras está fuera de rango la lista se queda con el último válido, y
  // el error lo dice. Vacío también es error: Personalizado se abre con los días actuales, así
  // que vacío solo ocurre si se borró.
  const [customDays, setCustomDays] = useState<string | null>(null)
  const customN = Number(customDays)
  const customInvalid =
    customDays !== null && (!customDays || customN < 1 || customN > MAX_DAYS)

  function changeCustomDays(raw: string) {
    // Solo dígitos y hasta 3: lo que no cabe no se alcanza a escribir.
    const v = raw.replace(/\D/g, "").slice(0, 3)
    setCustomDays(v)
    const n = Number(v)
    if (v && n >= 1 && n <= MAX_DAYS && n !== filters.days)
      onFiltersChange({ ...filters, days: n }, true)
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title="Elegir movimiento"
      cancel={{ label: "Cancelar", disabled: busy, onClick: () => onOpenChange(false) }}
      className="sm:max-w-md"
    >
      <div className="flex flex-col">
        <p className="py-3 text-caption text-muted-foreground">
          Cargos del banco en la categoría de esta recurrente. Elige el que
          corresponde a este período: no se crea nada nuevo, el movimiento pasa
          a ser el cobro.
        </p>

        <SearchInput
          id="recurring-link-q"
          value={filters.q}
          onValueChange={(q) => onFiltersChange({ ...filters, q })}
          placeholder="Buscar por descripción…"
          aria-label="Buscar movimiento"
        />

        <div className="mt-4 space-y-2">
          <span className="block text-caption font-semibold text-muted-foreground">
            Días hacia atrás
          </span>
          <div className="flex flex-wrap gap-2">
            {DAY_PRESETS.map((n) => (
              <Chip
                key={n}
                active={customDays === null && filters.days === n}
                onClick={() => {
                  setCustomDays(null)
                  if (filters.days !== n)
                    onFiltersChange({ ...filters, days: n })
                }}
              >
                {n}
              </Chip>
            ))}
            <Chip
              active={customDays !== null}
              onClick={() =>
                customDays === null && setCustomDays(String(filters.days))
              }
            >
              Personalizado
            </Chip>
          </div>
          {customDays !== null && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Input
                  id="recurring-link-days"
                  inputMode="numeric"
                  maxLength={3}
                  value={customDays}
                  onChange={(e) => changeCustomDays(e.target.value)}
                  aria-label="Días hacia atrás"
                  aria-invalid={customInvalid}
                  aria-describedby={
                    customInvalid ? "recurring-link-days-error" : undefined
                  }
                  className="tabular h-11 w-24 text-body md:text-body"
                />
                <span className="text-callout text-muted-foreground">
                  días
                </span>
              </div>
              {customInvalid && (
                <p
                  id="recurring-link-days-error"
                  className="text-caption text-destructive"
                >
                  Escribe entre 1 y {MAX_DAYS} días.
                </p>
              )}
            </div>
          )}
        </div>

        {items === null ? (
          <p className="py-8 text-center text-callout text-muted-foreground">
            Buscando movimientos…
          </p>
        ) : items === "error" ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <p className="text-callout text-muted-foreground">
              No se pudieron cargar los movimientos.
            </p>
            <Button variant="secondary" onClick={onRetry} className="h-11">
              Reintentar
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-callout text-balance text-muted-foreground">
            No hay movimientos para elegir.
          </p>
        ) : (
          // Filas en tono de la hoja, como las demás.
          <ul
            className="tone-rows mt-4"
            aria-busy={busy}
          >
            {items.map((tx) => (
              <li key={tx.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={(event) => {
                    selectedRow.current = event.currentTarget
                    setPending(tx)
                  }}
                  className="press flex min-h-11 w-full items-center gap-3 rounded-lg px-4 py-2.5 text-left hover:bg-surface-3 disabled:pointer-events-none disabled:opacity-45"
                >
                  <span className="min-w-0 flex-1">
                    {tx.requiresConfirmation && (
                      <span className="block text-caption font-semibold text-primary">
                        Posible pago con otra descripción
                      </span>
                    )}
                    <span className="block truncate text-callout font-semibold">
                      {tx.description}
                    </span>
                    <span className="block truncate text-caption text-muted-foreground">
                      {formatDateHeader(tx.date)}
                      {tx.categoryName && <span className="ml-3">{tx.categoryName}</span>}
                    </span>
                  </span>
                  <span className="tabular shrink-0 text-callout font-semibold">
                    {signedAmount(tx)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <AlertDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
      >
        <AlertDialogContent
          className="max-h-[85dvh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (!selectedRow.current?.isConnected) return
            event.preventDefault()
            selectedRow.current.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending?.requiresConfirmation ? `¿Este cargo corresponde a ${template.label}?` : "¿Usar este movimiento?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pending?.requiresConfirmation
                ? `La descripción del banco es distinta. Este cargo reemplazará la reserva de ${formatMoney(template.baseAmount, template.currency as CurrencyCode)} solo en este período. Si cancelas, se conservan ambos.`
                : "Queda como el cobro del período en curso y adopta la categoría de la recurrente. No se puede deshacer desde aquí."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pending && (
            <div className="flex items-center gap-3 rounded-lg bg-secondary px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-callout font-semibold wrap-anywhere">
                  {pending.description}
                </span>
                <span className="block text-caption text-muted-foreground">
                  {formatDateHeader(pending.date)}
                </span>
              </span>
              <span className="tabular shrink-0 text-callout font-semibold">
                {signedAmount(pending)}
              </span>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={() => pending && onPick(pending)}
            >
              {pending?.requiresConfirmation ? "Confirmar pago" : "Vincular"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ResponsiveModal>
  )
}
