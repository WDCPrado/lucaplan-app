import type { CategoryDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import type { PaceFrequency } from "@/arch/v1/domain/finance/pace.domain"

const LABELS: Record<PaceFrequency, { free: string; over: string }> = {
  daily: { free: "Libre hoy", over: "Exceso de hoy" },
  weekly: { free: "Libre esta semana", over: "Exceso semanal" },
}

export type PaceFigure = { left: number | null; label: string }

export function paceFigure(
  c: Pick<CategoryDTO, "inPlan" | "available" | "pace">
): PaceFigure | null {
  if (!c.pace || (c.inPlan && c.available < 0)) return null
  if (c.pace.budget <= 0) return { left: null, label: "Sin margen" }
  const { free, over } = LABELS[c.pace.frequency]
  return { left: c.pace.left, label: c.pace.left < 0 ? over : free }
}
