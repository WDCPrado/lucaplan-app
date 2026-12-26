// El tope global sigue al ingreso solo (WDC-178): tras una escritura que puede mover el total del
// plan (ingreso − déficit del período anterior), el tope del período en curso que sigue al
// ingreso queda igual a ese total, como si se hubiera apretado «Igualar al ingreso». Sigue el tope
// con la marca `followsIncome` (la pone Igualar, heredada como el tope) y el que no existe; uno
// escrito a mano no se toca.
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

// Lo que muestra el toast del ingreso: si el tope cambió y el tope vigente (modo de la vista).
export type FollowIncomeSeed = { seeded: boolean; total: number | null }

// Un modo: devuelve null si no corresponde seguir (otro modo sin tope).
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
  if (!current && !isViewMode) return null // no se le crea un tope a un modo que nadie usa
  if (current && !current.followsIncome) return { seeded: false, total: limit }
  const [view, debt] = await Promise.all([
    getBudgetView(deps, userId, year, month, { today }),
    getPreviousMonthDebt(deps, userId, year, month, today),
  ])
  const total = planTotal(view.income, debt)
  // Un total en 0 no se escribe (dejar el tope en cero es decisión del usuario, ver
  // lib/plan-total.ts): la marca se conserva y el tope vuelve a seguir cuando entre ingreso.
  if (total === limit || total === 0) return { seeded: false, total: limit }
  const seeded = await deps.monthlyBudgets.setFollowingIncome({
    mode, userId, year, month, globalLimit: Money.of(total, "CLP"),
  })
  return { seeded, total: seeded ? total : limit }
}

/**
 * Corre la escritura y después alinea el tope. `allModes`: la escritura toca movimientos, que
 * comparten los dos modos; las fuentes de ingreso son de un modo (sin `allModes`). Un fallo del
 * seguimiento no rompe la escritura, que ya quedó guardada: se registra y sigue.
 *
 * ponytail: sin lock. Dos escrituras concurrentes pueden dejar el total de la primera; la marca
 * sigue puesta, así que la próxima escritura que mueva ingresos lo corrige.
 */
export async function followIncome<T>(
  deps: FollowIncomeDeps,
  userId: string,
  mutate: () => Promise<T>,
  opts: { allModes?: boolean; today?: string } = {}
): Promise<{ result: T; seed: FollowIncomeSeed | null }> {
  const result = await mutate()
  return { result, seed: await alignGlobalLimit(deps, userId, opts) }
}

/** El seguimiento solo, para quien ya escribió (la sincronización por correo). Nunca lanza. */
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

/**
 * El cron del inicio de período (WDC-186): sin escritura que lo dispare, el tope de un período
 * nuevo quedaba en el del anterior. Solo quien tiene algún tope con la marca, en cualquier modo:
 * a quien nunca la tuvo no se le crea un tope. `alignGlobalLimit` no lanza, así que un usuario
 * que falla no corta a los demás. `adjusted` cuenta los del modo de la vista.
 */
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

/**
 * «Igualar al ingreso» (la app o el agente): guarda el tope con la marca y, si es el período en
 * curso, lo deja en el total que calcula el servidor; el número que mandó el cliente puede estar
 * viejo. Otro período se guarda tal cual. Sin `followIncome` es un tope a mano, sin seguimiento.
 */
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
