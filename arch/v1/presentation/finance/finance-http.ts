import { scopeBudgetPeriod } from "../../application/finance-use-cases/budget-period-use-cases.ts"
import { cache } from "react"
import { ZodError } from "zod"

import { sessionGateway } from "../../infrastructure/auth/session.gateway.ts"
import type { Actor } from "../../domain/authorization/authorization.domain.ts"
import { domainErrorStatus } from "../../application/domain-error-status.ts"
import {
  accountRepository,
  balanceBucketRepository,
  bankRepository,
  categoryRepository,
  monthlyBudgetRepository,
  transactionRepository,
} from "../../infrastructure/database/prisma/finance.infrastructure.ts"
import { correctionRepository } from "../../infrastructure/database/prisma/categorization-correction.infrastructure.ts"
import { reimbursementReadRepository } from "../../infrastructure/database/prisma/reimbursement-read.infrastructure.ts"
import { recurringTemplateRepository } from "../../infrastructure/database/prisma/recurring.infrastructure.ts"
import { installmentPlanRepository } from "../../infrastructure/database/prisma/installment.infrastructure.ts"
import { budgetPeriodRepository } from "../../infrastructure/database/prisma/budget-period.infrastructure.ts"
import { incomeSourceRepository } from "../../infrastructure/database/prisma/income-source.infrastructure.ts"
import { thirdPartyFundRepository } from "../../infrastructure/database/prisma/third-party-fund.infrastructure.ts"
import { bankReconciliationStore } from "../../infrastructure/database/prisma/bank-reconciliation.infrastructure.ts"
import { currentBudgetPeriod } from "../../application/finance-use-cases/budget-period-use-cases.ts"
import { todayKey } from "../../../shared/today.ts"
import { openaiCategorizationProvider } from "../../infrastructure/http/ai/openai-categorization.provider.ts"
import { exchangeRateProvider } from "../../infrastructure/http/exchange/usd-clp.ts"
import { memoizeReads, type MemoStore } from "./request-memo.ts"

export const financeDeps = {
  accounts: accountRepository,
  banks: bankRepository,
  balanceBuckets: balanceBucketRepository,
  categories: categoryRepository,
  transactions: transactionRepository,
  monthlyBudgets: monthlyBudgetRepository,
  reimbursements: reimbursementReadRepository,
  recurring: recurringTemplateRepository,
  installments: installmentPlanRepository,
  budgetPeriod: budgetPeriodRepository,
  categorization: openaiCategorizationProvider,
  corrections: correctionRepository,
  exchangeRates: exchangeRateProvider,
  bankReconciliation: bankReconciliationStore,
  incomeSources: incomeSourceRepository,
  thirdPartyFunds: thirdPartyFundRepository,
}

const requestStore = cache((): MemoStore => new Map())

export const financePageDeps = memoizeReads(financeDeps, requestStore)

function errorStatus(e: unknown): number {
  return domainErrorStatus(e) ?? 500
}

function jsonResponse(data: unknown, status: number): Response {
  const body = JSON.stringify(data, (_k, v) =>
    typeof v === "bigint" ? Number(v) : v
  )
  return new Response(body, {
    status,
    headers: { "content-type": "application/json" },
  })
}

export async function withUser(
  req: Request,
  fn: (userId: string) => Promise<unknown>,
  okStatus = 200
): Promise<Response> {
  return withActor(req, (actor) => fn(actor.userId), okStatus)
}

export async function withActor(
  req: Request,
  fn: (actor: Actor) => Promise<unknown>,
  okStatus = 200
): Promise<Response> {
  const actor = await sessionGateway.getActor(req.headers)
  if (!actor) return jsonResponse({ error: "unauthorized" }, 401)
  return respond(() => fn(actor), okStatus)
}

export async function respond(fn: () => Promise<unknown>, okStatus = 200): Promise<Response> {
  try {
    return jsonResponse(await fn(), okStatus)
  } catch (e) {
    const status = errorStatus(e)
    if (status === 500 && !(e instanceof ZodError)) {
      console.error(e)
      return jsonResponse({ error: "Algo salió mal. Intenta de nuevo." }, 500)
    }
    return jsonResponse(
      {
        error:
          e instanceof ZodError
            ? (e.issues[0]?.message ?? "Datos inválidos")
            : (e as Error).message,
      },
      status
    )
  }
}

export async function periodOf(
  req: Request,
  userId: string,
  deps = financeDeps
): Promise<{ year: number; month: number }> {
  const sp = new URL(req.url).searchParams
  const year = Number(sp.get("year"))
  const month = Number(sp.get("month"))
  if (year && month) return { year, month }
  const now = await currentBudgetPeriod(deps, userId, todayKey())
  return { year: year || now.year, month: month || now.month }
}

export function financeForRequest(req: Request, userId: string) {
  return scopeBudgetPeriod(financeDeps, userId, new URL(req.url).searchParams.get("mode") ?? undefined)
}
