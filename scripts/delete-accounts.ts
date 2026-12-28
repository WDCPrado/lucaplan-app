import { runDueDeletions } from "../arch/v1/application/privacy-use-cases/data-deletion-use-cases.ts"
import { dataDeletionDeps } from "../arch/v1/infrastructure/database/prisma/data-deletion.infrastructure.ts"
import { prisma } from "../arch/v1/infrastructure/database/prisma/client.ts"

try {
  const { deleted, failed } = await runDueDeletions(dataDeletionDeps)
  console.log(`[${new Date().toISOString()}] Borrado de cuentas: ${deleted} borradas, ${failed} con error.`)
  if (failed) process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
