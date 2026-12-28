import { headers } from "next/headers"
import { redirect } from "next/navigation"

import { auth } from "@/arch/v1/infrastructure/auth/auth"
import { todayKey } from "@/lib/finance-format"
import { currentBudgetPeriod, getBudgetPeriod } from "@/arch/v1/application/finance-use-cases/budget-period-use-cases"
import { financePageDeps } from "@/arch/v1/presentation/finance/finance-http"
import {
  listAccounts,
  listRecurringView,
  listInstallmentsView,
  getBudgetView,
} from "@/arch/v1/application/finance-use-cases/finance-read"
import { getPeriodCommitments } from "@/arch/v1/application/finance-use-cases/plan-period-use-case"
import { RecurringView } from "@/components/finance/recurring-view"

export default async function RecurringPage() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) redirect("/login")

  const userId = session.user.id
  const today = todayKey()
  const now = await currentBudgetPeriod(financePageDeps, userId, today)
  const { mode } = await getBudgetPeriod(financePageDeps, userId)
  const [templates, plans, accounts, budget, commitments] = await Promise.all([
    listRecurringView(financePageDeps, userId),
    listInstallmentsView(financePageDeps, userId),
    listAccounts(financePageDeps, userId),
    getBudgetView(financePageDeps, userId, now.year, now.month),
    getPeriodCommitments(financePageDeps, userId, today),
  ])

  return (
    <RecurringView
      templates={templates}
      plans={plans}
      accounts={accounts}
      categories={budget.categories}
      commitments={commitments}
      periodName={mode === "card_cycle" ? "este ciclo" : "este mes"}
    />
  )
}
