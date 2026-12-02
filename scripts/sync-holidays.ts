import { syncHolidays } from "../arch/v1/infrastructure/database/prisma/holiday.infrastructure.ts"
import { prisma } from "../arch/v1/infrastructure/database/prisma/client.ts"

try {
  console.log("[holidays]", await syncHolidays())
} catch (error) {
  console.error("[holidays] synchronization failed:", (error as Error).message)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
