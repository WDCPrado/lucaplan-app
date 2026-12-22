import { formatCLP } from "@/lib/finance-format"
import type { CategoryDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { ListRow, SectionCard } from "./blocks"

/**
 * «Por revisar»: todo lo que pide una decisión en el mes, en un solo bloque y sin color de alarma.
 * Sin pendientes no se dibuja.
 *
 * El excedente del mes (gasto sobre el tope global) y el de los topes (lo que se pasó categoría por
 * categoría) son dos cifras distintas: van en filas propias y no se suman.
 */
export function ReviewSection({
  monthOverspend,
  capsOverspend,
  netPosition,
  remainingToAllocate,
  categories,
  onOpenPlan,
  onOpenCategory,
  onOpenLiquidity,
}: {
  monthOverspend: number
  capsOverspend: number
  netPosition: number
  remainingToAllocate: number | null // null = sin tope global
  categories: CategoryDTO[]
  onOpenPlan: () => void
  onOpenCategory: (id: string) => void
  onOpenLiquidity: () => void
}) {
  // Las culpables del excedente de topes, la más pasada primero (mismo criterio que la cifra: gasto
  // en el plan, también las sin tope, y solo lo confirmado).
  const over = categories
    .filter((c) => c.type === "expense" && c.inPlan && c.used > c.limit)
    .sort((a, b) => b.used - b.limit - (a.used - a.limit))
  const rows: { title: string; value: number; onClick: () => void }[] = []
  if (monthOverspend > 0)
    rows.push({
      title: "Sobre el tope de gasto",
      value: monthOverspend,
      onClick: onOpenPlan,
    })
  if (capsOverspend > 0 && over.length > 0)
    rows.push({
      title:
        over.length === 1
          ? "1 tope superado"
          : `${over.length} topes superados`,
      value: capsOverspend,
      onClick: () => onOpenCategory(over[0].id),
    })
  if (netPosition < 0)
    rows.push({
      title: "Cuentas en negativo",
      value: netPosition,
      onClick: onOpenLiquidity,
    })
  if (remainingToAllocate !== null && remainingToAllocate !== 0)
    rows.push({
      title: remainingToAllocate < 0 ? "Asignado de más" : "Tope sin asignar",
      value: Math.abs(remainingToAllocate),
      onClick: onOpenPlan,
    })
  if (rows.length === 0) return null

  return (
    <SectionCard title="Por revisar" list>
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
    </SectionCard>
  )
}
