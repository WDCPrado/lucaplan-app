import type {
  AccountRepository,
  BalanceBucketRepository,
  BankRepository,
  CategoryRepository,
  MonthlyBudgetRepository,
  TransactionRepository,
} from "../../domain/finance/finance.domain.ts"
import type { InstallmentPlanRepository } from "../../domain/finance/installment.domain.ts"
import type { RecurringTemplateRepository } from "../../domain/finance/recurring.domain.ts"
import type { BudgetPeriodRepository } from "../../domain/finance/budget-period.domain.ts"

export type MemoStore = Map<string, Promise<unknown>>

export type MemoizedPorts = {
  accounts: AccountRepository
  banks: BankRepository
  balanceBuckets: BalanceBucketRepository
  categories: CategoryRepository
  monthlyBudgets: MonthlyBudgetRepository
  transactions: TransactionRepository
  installments: InstallmentPlanRepository
  recurring: RecurringTemplateRepository
  budgetPeriod: BudgetPeriodRepository
}

const READS = {
  accounts: ["listByUser"],
  banks: ["listByUser"],
  balanceBuckets: ["listByUser"],
  categories: ["listByUser", "listLimitsByUser"],
  monthlyBudgets: ["listByUser"],
  transactions: ["listByUserPeriod"],
  installments: ["listByUser"],
  recurring: ["listByUser"],
  budgetPeriod: ["get"],
} satisfies { [R in keyof MemoizedPorts]: readonly (keyof MemoizedPorts[R])[] }

export function memoizeReads<T extends MemoizedPorts>(
  deps: T,
  scope: () => MemoStore
): T {
  const out = { ...deps } as unknown as Record<string, Record<string, unknown>>
  for (const [repoName, methods] of Object.entries(READS)) {
    const repo = out[repoName]
    const wrapped = { ...repo }
    for (const method of methods as readonly string[]) {
      const call = repo?.[method]
      if (typeof call !== "function")
        throw new TypeError(
          `request-memo: falta ${repoName}.${method} en las deps recibidas.`
        )
      const read = call as (...args: unknown[]) => Promise<unknown>
      wrapped[method] = (...args: unknown[]): Promise<unknown> => {
        const store = scope()
        const key = `${repoName}.${method}(${JSON.stringify(args)})`
        const hit = store.get(key)
        if (hit) return hit
        const pending = read.apply(repo, args)
        store.set(key, pending)
        void pending.catch(() => {
          if (store.get(key) === pending) store.delete(key)
        })
        return pending
      }
    }
    out[repoName] = wrapped
  }
  return out as unknown as T
}
