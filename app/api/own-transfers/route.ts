import { withUser } from "@/arch/v1/presentation/finance/finance-http"
import { ownTransfers } from "@/arch/v1/application/finance-use-cases/own-transfers"
import { ownTransferDeps } from "@/arch/v1/infrastructure/database/prisma/own-transfer.infrastructure"
import { ownTransferActionSchema } from "@/lib/own-transfer-schemas"

export function GET(req: Request) {
  return withUser(req, (userId) => ownTransfers(ownTransferDeps, userId))
}

export function POST(req: Request) {
  return withUser(req, async (userId) => {
    const input = ownTransferActionSchema.parse(
      await req.json().catch(() => null)
    )
    return ownTransfers(ownTransferDeps, userId, input)
  })
}
