import {
  accountRepository,
  bankRepository,
  categoryRepository,
  monthlyBudgetRepository,
  transactionRepository,
} from "./finance.infrastructure.ts"
import { reimbursementReadRepository } from "./reimbursement-read.infrastructure.ts"
import { installmentPlanRepository } from "./installment.infrastructure.ts"
import { budgetPeriodRepository } from "./budget-period.infrastructure.ts"
import { incomeSourceRepository } from "./income-source.infrastructure.ts"
import { exchangeRateProvider } from "../../http/exchange/usd-clp.ts"
import { prisma } from "./client.ts"
import { alignGlobalLimits } from "../../../application/finance-use-cases/follow-income.ts"

export const planDeps = {
  accounts: accountRepository,
  banks: bankRepository,
  categories: categoryRepository,
  monthlyBudgets: monthlyBudgetRepository,
  transactions: transactionRepository,
  reimbursements: reimbursementReadRepository,
  installments: installmentPlanRepository,
  budgetPeriod: budgetPeriodRepository,
  exchangeRates: exchangeRateProvider,
  incomeSources: incomeSourceRepository,
}

export async function runFollowIncome(userId?: string): Promise<{ users: number; adjusted: number }> {
  const rows = await prisma.monthlyBudget.findMany({
    where: { followsIncome: true, userId },
    distinct: ["userId"],
    select: { userId: true },
  })
  return alignGlobalLimits(planDeps, rows.map((r) => r.userId))
}
