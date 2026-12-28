import { prisma } from "./client.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import type { Direction } from "../../../domain/finance/finance.domain.ts"
import { confirmFromMovements } from "../../../application/finance-use-cases/recurring-use-cases.ts"
import { recurringTemplateRepository } from "./recurring.infrastructure.ts"

export async function matchRecurringForImported(
  userId: string,
  externalIds: string[]
): Promise<number> {
  if (externalIds.length === 0) return 0
  const templates = await recurringTemplateRepository.listActiveByUser(userId)
  if (templates.length === 0) return 0

  const movements = await prisma.transaction.findMany({
    where: {
      userId,
      externalId: { in: externalIds },
      isInternal: false,
      recurringTemplateId: null,
      installmentItemId: null,
    },
  })

  const claimed = await confirmFromMovements(
    { recurring: recurringTemplateRepository },
    templates,
    movements.map((row) => ({
      id: row.id,
      description: row.description,
      amount: Money.of(row.amount.toString(), row.currency as CurrencyCode),
      direction: row.direction as Direction,
      date: row.transactionDate,
      accountId: row.accountId,
    }))
  )
  return claimed.size
}
