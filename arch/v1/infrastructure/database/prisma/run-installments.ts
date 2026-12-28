import { parseLoanPayment } from "../../../domain/finance/bank-text.ts"
import { prisma } from "./client.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import { adoptLoanInstallment } from "../../../application/finance-use-cases/installment-use-cases.ts"
import { installmentPlanRepository } from "./installment.infrastructure.ts"

const deps = { installments: installmentPlanRepository }

export async function runInstallmentsForImported(
  userId: string,
  externalIds: string[]
): Promise<number> {
  if (externalIds.length === 0) return 0

  const rows = await prisma.transaction.findMany({
    where: {
      userId, externalId: { in: externalIds }, installmentItemId: null, recurringTemplateId: null,
      status: "confirmed", direction: "debit", isInternal: false,
    },
    select: {
      id: true,
      accountId: true,
      amount: true,
      currency: true,
      transactionDate: true,
      description: true,
    },
    orderBy: { transactionDate: "asc" },
  })

  let registered = 0
  for (const row of rows) {
    const payment = parseLoanPayment(row.description)
    if (payment) {
      const claimed = await adoptLoanInstallment(deps, {
        transactionId: row.id,
        accountId: row.accountId,
        amount: Money.of(row.amount.toString(), row.currency as CurrencyCode),
        date: row.transactionDate,
        ...payment,
      })
      if (claimed) registered++
    }
  }
  return registered
}
