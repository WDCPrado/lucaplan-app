import { headers } from "next/headers"
import { redirect } from "next/navigation"

import { auth } from "@/arch/v1/infrastructure/auth/auth"
import { todayKey } from "@/lib/finance-format"
import {
  closingOf,
  estimateClosing,
  periodOfDay,
  periodRange,
} from "@/arch/shared/billing-cycle"
import {
  financeDeps,
  financePageDeps,
} from "@/arch/v1/presentation/finance/finance-http"
import {
  getCurrentLiquidity,
  listAccounts,
  getBudgetView,
  getPreviousMonthDebt,
  getLinkedTransactionDTO,
  listTransactions,
} from "@/arch/v1/application/finance-use-cases/finance-read"
import { listThirdPartyFunds } from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"
import { materializeUserPeriods } from "@/arch/v1/application/finance-use-cases/recurring-use-cases"
import { getPaceFrequency } from "@/arch/v1/application/finance-use-cases/pace-use-cases"
import { getBudgetPeriod } from "@/arch/v1/application/finance-use-cases/budget-period-use-cases"
import { paceDeps } from "@/arch/v1/infrastructure/database/prisma/pace.infrastructure"
import { ownTransfers } from "@/arch/v1/application/finance-use-cases/own-transfers"
import { ownTransferDeps } from "@/arch/v1/infrastructure/database/prisma/own-transfer.infrastructure"
import { Dashboard } from "@/components/finance/dashboard"
import { PushPrompt } from "@/components/pwa/push-prompt"
import { prDemoAccount } from "@/lib/pr-demo"
import { getOnboardingStatusFor } from "@/arch/v1/infrastructure/database/prisma/onboarding-deps"

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    year?: string
    month?: string
    outlook?: string
    reason?: string
    tx?: string
  }>
}) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) redirect("/login")

  const sp = await searchParams
  const userId = session.user.id
  const today = todayKey()
  const { mode, overrides, holidays } = await getBudgetPeriod(financePageDeps, userId)
  const current = periodOfDay(today, mode, overrides, holidays)
  const year = Number(sp.year) || current.year
  const month = Number(sp.month) || current.month
  const range = periodRange(year, month, mode, overrides, holidays)
  const cycle = {
    mode,
    range,
    closing: { ...closingOf(year, month, overrides, holidays), estimate: estimateClosing(year, month, holidays) },
    current,
  }

  for (const key of new Set([range.start.slice(0, 7), range.end.slice(0, 7)]))
    await materializeUserPeriods(
      financeDeps,
      userId,
      Number(key.slice(0, 4)),
      Number(key.slice(5, 7))
    ).catch(() => {})

  const paceFrequency = await getPaceFrequency(paceDeps, userId)
  const [
    summary,
    accounts,
    thirdParty,
    budget,
    transactions,
    previousMonthDebt,
    onboardingStatus,
    pendingTransfers,
  ] = await Promise.all([
    getCurrentLiquidity(financePageDeps, userId),
    listAccounts(financePageDeps, userId),
    listThirdPartyFunds(financePageDeps, userId),
    getBudgetView(financePageDeps, userId, year, month, {
      frequency: paceFrequency,
      today,
    }),
    listTransactions(financePageDeps, userId, year, month),
    getPreviousMonthDebt(financePageDeps, userId, year, month).catch(() => 0),
    getOnboardingStatusFor(userId),
    ownTransfers(ownTransferDeps, userId)
      .then(view => view.suggestions.length + view.history.length + Number(view.hasAmbiguous))
      .catch(() => 0),
  ])

  const openTx = sp.tx
    ? (transactions.find((t) => t.id === sp.tx) ??
      (await getLinkedTransactionDTO(financePageDeps, userId, sp.tx).catch(
        () => null
      )))
    : null

  return (
    <>
      {!prDemoAccount() && (
        <PushPrompt vapidPublicKey={process.env.VAPID_PUBLIC_KEY ?? ""} />
      )}
      <Dashboard
        period={{ year, month, mode }}
        cycle={cycle}
        summary={summary}
        accounts={accounts}
        thirdParty={thirdParty}
        budget={budget}
        transactions={transactions}
        previousMonthDebt={previousMonthDebt}
        outlookResult={sp.outlook ?? null}
        outlookReason={sp.reason ?? null}
        openTx={openTx}
        pendingTransfers={pendingTransfers}
        onboardingStatus={onboardingStatus}
      />
    </>
  )
}
