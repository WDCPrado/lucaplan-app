import { runDueDeletions } from "@/arch/v1/application/privacy-use-cases/data-deletion-use-cases"
import { dataDeletionDeps } from "@/arch/v1/infrastructure/database/prisma/data-deletion.infrastructure"
import { cronAuthorized } from "../cron-auth"

export async function POST(req: Request) {
  if (!cronAuthorized(req))
    return Response.json({ error: "unauthorized" }, { status: 401 })
  const result = await runDueDeletions(dataDeletionDeps)
  return Response.json(result, { status: result.failed ? 500 : 200 })
}
