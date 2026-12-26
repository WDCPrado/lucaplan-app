// Período del presupuesto (mes calendario o ciclo de la tarjeta). Depende solo de domain y de la
// función pura del rango en `arch/shared`.
import {
  InvalidBudgetPeriodError,
  PERIOD_MODES,
  type BudgetPeriodRepository,
} from "../../domain/finance/budget-period.domain.ts"
import {
  closingOf,
  isValidClosing,
  periodOfDay,
  periodRange,
  type ClosingOverrides,
  type PeriodMode,
  type PeriodRange,
} from "../../../shared/billing-cycle.ts"

// Opcional a propósito: sin el repo el período es el mes calendario, que es lo que siguen usando
// los caminos que no son el presupuesto (recordatorios de vencimiento, dedupe de fotos).
export type BudgetPeriodDeps = {
  budgetPeriod?: BudgetPeriodRepository
  periodSettings?: BudgetPeriodSettings
}

export type BudgetPeriodSettings = {
  mode: PeriodMode
  overrides: ClosingOverrides
  holidays?: string[]
}

/** Modo y cierres guardados; sin modo configurado, mes calendario. */
export async function getBudgetPeriod(
  deps: BudgetPeriodDeps,
  userId: string
): Promise<BudgetPeriodSettings> {
  if (deps.periodSettings) return deps.periodSettings
  if (!deps.budgetPeriod) return { mode: "calendar", overrides: {} }
  const { mode, overrides, holidays } = await deps.budgetPeriod.get(userId)
  return { mode: mode ?? "calendar", overrides, holidays }
}

/** Captura modo y cierres una vez; las lecturas y escrituras anidadas usan el mismo plan. */
export async function scopeBudgetPeriod<T extends BudgetPeriodDeps>(
  deps: T,
  userId: string,
  mode?: string
): Promise<T & { periodSettings: BudgetPeriodSettings }> {
  if (mode !== undefined && !(PERIOD_MODES as readonly string[]).includes(mode))
    throw new InvalidBudgetPeriodError("Modo de presupuesto inválido")
  const settings = await getBudgetPeriod(deps, userId)
  return { ...deps, periodSettings: { ...settings, mode: mode as PeriodMode | undefined ?? settings.mode } }
}

/** Rango de fechas del mes (year, month) del presupuesto según el modo guardado. */
export async function rangeOf(
  deps: BudgetPeriodDeps,
  userId: string,
  year: number,
  month: number
): Promise<PeriodRange> {
  const { mode, overrides, holidays } = await getBudgetPeriod(deps, userId)
  return periodRange(year, month, mode, overrides, holidays)
}

/** Mes del presupuesto en curso para el día civil `today` ("YYYY-MM-DD"), con su rango. */
export async function currentBudgetPeriod(
  deps: BudgetPeriodDeps,
  userId: string,
  today: string
): Promise<{ year: number; month: number; range: PeriodRange }> {
  const { mode, overrides, holidays } = await getBudgetPeriod(deps, userId)
  const { year, month } = periodOfDay(today, mode, overrides, holidays)
  return { year, month, range: periodRange(year, month, mode, overrides, holidays) }
}

export async function setBudgetPeriodMode(
  deps: { budgetPeriod: BudgetPeriodRepository },
  userId: string,
  mode: string
): Promise<PeriodMode> {
  if (!(PERIOD_MODES as readonly string[]).includes(mode))
    throw new InvalidBudgetPeriodError(
      `El modo debe ser uno de: ${PERIOD_MODES.join(", ")}`
    )
  await deps.budgetPeriod.setMode(userId, mode as PeriodMode)
  return mode as PeriodMode
}

/**
 * Corrige el cierre de (year, month) o, con `date: null`, vuelve al estimado. Devuelve el cierre
 * efectivo tras guardar. Una fecha fuera del mes se rechaza y no se guarda nada.
 */
export async function setCardClosing(
  deps: { budgetPeriod: BudgetPeriodRepository },
  userId: string,
  year: number,
  month: number,
  date: string | null
): Promise<{ date: string; estimated: boolean }> {
  if (!Number.isInteger(year) || year < 2000 || year > 2100)
    throw new InvalidBudgetPeriodError("Año inválido")
  if (!Number.isInteger(month) || month < 1 || month > 12)
    throw new InvalidBudgetPeriodError("Mes inválido")
  if (date !== null && !isValidClosing(year, month, date))
    throw new InvalidBudgetPeriodError(
      "El cierre debe ser una fecha dentro de ese mes"
    )
  await deps.budgetPeriod.setClosing(userId, year, month, date)
  const { overrides, holidays } = await deps.budgetPeriod.get(userId)
  return closingOf(year, month, overrides, holidays)
}
