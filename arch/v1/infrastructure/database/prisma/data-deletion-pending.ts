import { prisma } from "./client.ts"

export const PENDING_DELETION = { cancelledAt: null, completedAt: null }

export async function hasPendingDeletion(userId: string): Promise<boolean> {
  return (await prisma.dataDeletionRequest.count({ where: { userId, ...PENDING_DELETION } })) > 0
}
