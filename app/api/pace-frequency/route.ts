// Frecuencia del ritmo de gasto (Configuración → Ritmo de gasto): diario o semanal.
// Cada persona ve y cambia solo la suya.
import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import {
  getPaceFrequency,
  setPaceFrequency,
} from "@/arch/v1/application/finance-use-cases/pace-use-cases"
import { paceDeps } from "@/arch/v1/infrastructure/database/prisma/pace.infrastructure"

export async function GET(req: Request) {
  return withUser(req, async (userId) => ({
    frequency: await getPaceFrequency(paceDeps, userId),
  }))
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const frequency = String(body?.frequency ?? "")
  return withUser(req, async (userId) => ({
    frequency: await setPaceFrequency(paceDeps, userId, frequency),
  }))
}
