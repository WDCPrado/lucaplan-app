import { ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatCLP } from "@/lib/finance-format"
import type { CategoryDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

// El exceso del mes tiene prioridad. El exceso por categorías no se suma al del mes.
export function OverspendBanner({
  capsOverspend,
  monthOverspend,
  categories,
  onOpenCategory,
}: {
  capsOverspend: number
  monthOverspend: number
  categories: CategoryDTO[]
  onOpenCategory: (id: string) => void
}) {
  if (monthOverspend <= 0 && capsOverspend <= 0) return null

  const worst = categories
    .filter((c) => c.type === "expense" && c.inPlan && c.used > c.limit)
    .sort((a, b) => b.used - b.limit - (a.used - a.limit))[0]
  const overMonth = monthOverspend > 0
  const text = (
    <span className="text-callout text-ink-2">
      <span className={cn("font-semibold whitespace-nowrap", overMonth ? "text-destructive" : "text-warning")}>
        {formatCLP(overMonth ? monthOverspend : capsOverspend)}
      </span>{" "}
      {overMonth ? "sobre el tope de gasto del mes" : "sobre los topes de categoría"}
    </span>
  )

  if (!worst) return <p role="status">{text}</p>
  return (
    <button
      type="button"
      onClick={() => onOpenCategory(worst.id)}
      className="flex min-h-(--ctl) max-w-full items-center gap-1 text-left hover:underline"
    >
      {text}
      <span className="sr-only">Ver {worst.name}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
    </button>
  )
}
