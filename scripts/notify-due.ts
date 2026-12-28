import { runDueReminders } from "../arch/v1/infrastructure/database/prisma/push-deps.ts"
import { prisma } from "../arch/v1/infrastructure/database/prisma/client.ts"

const arg = Number(process.argv[2])

try {
  const { users, sent } = await runDueReminders(
    Number.isFinite(arg) ? arg : undefined
  )
  console.log(
    `[${new Date().toISOString()}] Recordatorios OK: ${users} usuarios, ${sent} envíos.`
  )
} catch (e) {
  console.error(
    `[${new Date().toISOString()}] Recordatorios FALLARON:`,
    (e as Error).message
  )
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
