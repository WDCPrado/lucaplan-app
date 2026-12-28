import { PERIOD_MODES } from "../../domain/finance/budget-period.domain.ts"
import { Money } from "../../domain/finance/money.ts"
import { planTotal } from "../../../../lib/plan-total.ts"
import { todayKey } from "../../../shared/today.ts"
import { currentBudgetPeriod, getBudgetPeriod, scopeBudgetPeriod } from "./budget-period-use-cases.ts"
import { effectiveGlobalBudget } from "./budget-formulas.ts"
import { getBudgetView, getPreviousMonthDebt } from "./finance-read.ts"
import { setMonthlyBudget } from "./set-monthly-budget-use-case.ts"
import type { MonthlyBudget } from "../../domain/finance/finance.domain.ts"

export type FollowIncomeDeps = Parameters<typeof getBudgetView>[0]

export type FollowIncomeSeed = { seeded: boolean; total: number | null }

async function followMode(
  deps: FollowIncomeDeps,
  userId: string,
  today: string,
  isViewMode: boolean
): Promise<FollowIncomeSeed | null> {
  const { mode } = await getBudgetPeriod(deps, userId)
  const { year, month } = await currentBudgetPeriod(deps, userId, today)
  const current = effectiveGlobalBudget(await deps.monthlyBudgets.listByUser(userId, mode), year, month)
  const limit = current ? current.globalLimit.toMajor() : null
  if (!current && !isViewMode) return null
  if (current && !current.followsIncome) return { seeded: false, total: limit }
  const [view, debt] = await Promise.all([
    getBudgetView(deps, userId, year, month, { today }),
    getPreviousMonthDebt(deps, userId, year, month, today),
  ])
  const total = planTotal(view.income, debt)
  if (total === limit || total === 0) return { seeded: false, total: limit }
  const seeded = await deps.monthlyBudgets.setFollowingIncome({
    mode, userId, year, month, globalLimit: Money.of(total, "CLP"),
  })
  return { seeded, total: seeded ? total : limit }
}

export async function followIncome<T>(
  deps: FollowIncomeDeps,
  userId: string,
  mutate: () => Promise<T>,
  opts: { allModes?: boolean; today?: string } = {}
): Promise<{ result: T; seed: FollowIncomeSeed | null }> {
  const result = await mutate()
  return { result, seed: await alignGlobalLimit(deps, userId, opts) }
}

export async function alignGlobalLimit(
  deps: FollowIncomeDeps,
  userId: string,
  opts: { allModes?: boolean; today?: string } = {}
): Promise<FollowIncomeSeed | null> {
  const today = opts.today ?? todayKey()
  let seed: FollowIncomeSeed | null = null
  try {
    const { mode } = await getBudgetPeriod(deps, userId)
    const modes = opts.allModes ? [mode, ...PERIOD_MODES.filter((m) => m !== mode)] : [mode]
    for (const [i, m] of modes.entries()) {
      try {
        const out = await followMode(await scopeBudgetPeriod(deps, userId, m), userId, today, i === 0)
        if (i === 0) seed = out
      } catch (error) {
        console.error(`followIncome: no se pudo ajustar el tope (${m})`, error)
      }
    }
  } catch (error) {
    console.error("followIncome: no se pudo leer el modo del plan", error)
  }
  return seed
}

export async function alignGlobalLimits(
  deps: FollowIncomeDeps,
  userIds: string[],
  opts: { today?: string } = {}
): Promise<{ users: number; adjusted: number }> {
  let users = 0
  let adjusted = 0
  for (const userId of userIds) {
    let follows = false
    try {
      for (const m of PERIOD_MODES)
        if ((await deps.monthlyBudgets.listByUser(userId, m)).some((b) => b.followsIncome)) follows = true
    } catch (error) {
      console.error("followIncome: no se pudieron leer los topes", error)
      continue
    }
    if (!follows) continue
    users++
    if ((await alignGlobalLimit(deps, userId, { ...opts, allModes: true }))?.seeded) adjusted++
  }
  return { users, adjusted }
}

export async function setMonthlyBudgetFollowing(
  deps: FollowIncomeDeps,
  userId: string,
  input: Parameters<typeof setMonthlyBudget>[2],
  opts: { today?: string } = {}
): Promise<MonthlyBudget> {
  const saved = await setMonthlyBudget(deps, userId, input)
  if (!input.followIncome) return saved
  const today = opts.today ?? todayKey()
  const { year, month } = await currentBudgetPeriod(deps, userId, today)
  if (saved.year !== year || saved.month !== month) return saved
  const seed = await alignGlobalLimit(deps, userId, { today })
  return seed?.seeded && seed.total !== null ? { ...saved, globalLimit: Money.of(seed.total, "CLP") } : saved
}
