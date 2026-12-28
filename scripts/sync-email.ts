import { syncUserMailboxes } from "../arch/v1/application/finance-use-cases/email-connection-use-cases.ts"
import { makeEmailConnectionDeps } from "../arch/v1/infrastructure/database/prisma/email-connection.infrastructure.ts"
import { prisma } from "../arch/v1/infrastructure/database/prisma/client.ts"

async function resolveUserId(): Promise<string> {
  if (process.env.OUTLOOK_USER_ID) return process.env.OUTLOOK_USER_ID
  const mailbox = await prisma.emailMailbox.findFirst({
    where: { status: { in: ["active", "error"] } },
  })
  if (mailbox) return mailbox.userId
  throw new Error(
    "No hay un correo conectado. Conéctate en la app o configura OUTLOOK_USER_ID."
  )
}

try {
  const userId = await resolveUserId()
  const res = await syncUserMailboxes(makeEmailConnectionDeps(), userId)
  console.log(`[${new Date().toISOString()}] Sync email OK:`, res)
} catch (e) {
  console.error(
    `[${new Date().toISOString()}] Sync email FALLÓ:`,
    (e as Error).message
  )
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
