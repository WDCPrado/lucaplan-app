// Modo del período del presupuesto (switch del Inicio): mes calendario o ciclo de la tarjeta.
// Preferencia de cada persona, igual que el ritmo. Un modo inválido responde 422 con su `error`.
import {
  withUser,
  financeDeps,
} from "@/arch/v1/presentation/finance/finance-http"
import { setBudgetPeriodMode } from "@/arch/v1/application/finance-use-cases/budget-period-use-cases"

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null)
  const mode = String(body?.mode ?? "")
  return withUser(req, async (userId) => ({
    mode: await setBudgetPeriodMode(financeDeps, userId, mode),
  }))
}
