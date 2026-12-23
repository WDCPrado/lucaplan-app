import { formatCLP } from "@/lib/finance-format"
import type { CategoryDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { ListRow } from "./blocks"

/**
 * «Por revisar»: lo que pide una decisión en el período, junto y debajo del plan. Sin pendientes no
 * se dibuja.
 *
 * El excedente del mes (gasto sobre el tope global) y el de los topes (lo que se pasó categoría por
 * categoría) son dos cifras distintas: van en filas propias y no se suman.
 */
export function ReviewSection({
  monthOverspend,
  capsOverspend,
  netPosition,
  categories,
  onOpenPlan,
  onOpenCategory,
  onOpenLiquidity,
}: {
  monthOverspend: number
  capsOverspend: number
  netPosition: number | null // saldo de hoy; null = el período en pantalla no es el actual
  categories: CategoryDTO[]
  onOpenPlan: () => void
  onOpenCategory: (id: string) => void
  onOpenLiquidity: () => void
}) {
  // La más pasada primero, con el mismo criterio que la cifra: gasto en el plan y ya confirmado.
  const over = categories
    .filter((c) => c.type === "expense" && c.inPlan && c.used > c.limit)
    .sort((a, b) => b.used - b.limit - (a.used - a.limit))
  const rows: { title: string; value: number; onClick: () => void }[] = []
  if (monthOverspend > 0)
    rows.push({ title: "Sobre el tope de gasto", value: monthOverspend, onClick: onOpenPlan })
  if (capsOverspend > 0 && over.length > 0)
    rows.push({
      title: over.length === 1 ? `${over[0].name}: ${over[0].limit > 0 ? "tope superado" : "gasto sin tope"}` : `${over.length} categorías sobre su tope`,
      value: capsOverspend,
      onClick: () => onOpenCategory(over[0].id),
    })
  if (netPosition !== null && netPosition < 0)
    rows.push({ title: "Saldo neto negativo", value: netPosition, onClick: onOpenLiquidity })
  if (rows.length === 0) return null

  return (
    <section aria-labelledby="review-title" className="mt-5 min-w-0">
      <h2 id="review-title" className="text-title font-semibold">
        Por revisar
      </h2>
      {rows.map((r) => (
        <ListRow
          key={r.title}
          title={<span className="font-normal">{r.title}</span>}
          value={formatCLP(r.value)}
          onClick={r.onClick}
          chevron
          className="min-h-12"
        />
      ))}
    </section>
  )
}
