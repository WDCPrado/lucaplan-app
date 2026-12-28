import { runFollowIncome } from "@/arch/v1/infrastructure/database/prisma/follow-income.infrastructure"
import { cronAuthorized } from "../cron-auth"

export async function POST(req: Request) {
  if (!cronAuthorized(req))
    return Response.json({ error: "unauthorized" }, { status: 401 })
  return Response.json(await runFollowIncome())
}
