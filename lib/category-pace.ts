import type { CategoryDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

export type PaceFigure = { left: number | null; label: string }

export function paceFigure(
  c: Pick<CategoryDTO, "inPlan" | "available" | "pace">
): PaceFigure | null {
  if (!c.pace || (c.inPlan && c.available < 0)) return null
  if (c.pace.budget <= 0) return { left: null, label: "Sin margen" }
  const weekly = c.pace.frequency === "weekly"
  const left = c.pace.budget - c.pace.spent
  return {
    left,
    label:
      left < 0
        ? weekly ? "Exceso semanal" : "Exceso de hoy"
        : weekly ? "Libre esta semana" : "Libre hoy",
  }
}
