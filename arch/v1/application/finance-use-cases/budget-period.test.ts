// Modo del período y corrección del cierre: validación, valor por defecto y cierre efectivo.
// Corre con: node --test arch/v1/application/finance-use-cases/budget-period.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import {
  InvalidBudgetPeriodError,
  type BudgetPeriodRepository,
} from "../../domain/finance/budget-period.domain.ts"
import type { PeriodMode } from "../../../shared/billing-cycle.ts"
import {
  currentBudgetPeriod,
  getBudgetPeriod,
  scopeBudgetPeriod,
  rangeOf,
  setBudgetPeriodMode,
  setCardClosing,
} from "./budget-period-use-cases.ts"
import { setMonthlyBudget } from "./set-monthly-budget-use-case.ts"
import type { MonthlyBudgetRepository } from "../../domain/finance/finance.domain.ts"

test("el modo de la vista y su rango permanecen juntos aunque otra pestaña cambie el modo", async () => {
  const deps = memoryRepo()
  let savedMode: PeriodMode | undefined
  const monthlyBudgets = {
    set: async (input) => { savedMode = input.mode; return { id: "budget", ...input } },
    listByUser: async () => [],
    setFollowingIncome: async () => false,
  } satisfies MonthlyBudgetRepository
  await deps.budgetPeriod.setMode("ana", "card_cycle")
  const calendarView = await scopeBudgetPeriod({ ...deps, monthlyBudgets }, "ana", "calendar")
  assert.deepEqual(await rangeOf(calendarView, "ana", 2026, 10), { start: "2026-10-01", end: "2026-10-31" })
  await setMonthlyBudget(calendarView, "user", { year: 2026, month: 10, globalLimit: 1000 })
  assert.equal(savedMode, "calendar")
  const active = await scopeBudgetPeriod(deps, "ana")
  await deps.budgetPeriod.setMode("ana", "calendar")
  assert.equal((await getBudgetPeriod(active, "ana")).mode, "card_cycle")
  assert.deepEqual(await rangeOf(active, "ana", 2026, 10), { start: "2026-09-23", end: "2026-10-22" })
  await assert.rejects(scopeBudgetPeriod(deps, "ana", "other"), InvalidBudgetPeriodError)
})

// Repo en memoria con la misma forma que las filas de `user_setting`: cada persona, lo suyo.
function memoryRepo() {
  const people = new Map<string, { mode: PeriodMode | null; overrides: Record<string, string> }>()
  const of = (userId: string) => {
    if (!people.has(userId)) people.set(userId, { mode: null, overrides: {} })
    return people.get(userId)!
  }
  const repo: BudgetPeriodRepository = {
    async get(userId) {
      return { mode: of(userId).mode, overrides: { ...of(userId).overrides } }
    },
    async setMode(userId, mode) {
      of(userId).mode = mode
    },
    async setClosing(userId, year, month, date) {
      const key = `${year}-${String(month).padStart(2, "0")}`
      if (date === null) delete of(userId).overrides[key]
      else of(userId).overrides[key] = date
    },
  }
  return { budgetPeriod: repo }
}

test("sin modo guardado (o sin repo) el período es el mes calendario", async () => {
  assert.equal((await getBudgetPeriod(memoryRepo(), "ana")).mode, "calendar")
  assert.deepEqual(await rangeOf({}, "ana", 2026, 9), {
    start: "2026-09-01",
    end: "2026-09-30",
  })
})

test("modo tarjeta: el 28/09/2026 el mes en curso es octubre, 23/09 → 22/10", async () => {
  const deps = memoryRepo()
  await setBudgetPeriodMode(deps, "ana", "card_cycle")
  assert.deepEqual(await currentBudgetPeriod(deps, "ana", "2026-09-28"), {
    year: 2026,
    month: 10,
    range: { start: "2026-09-23", end: "2026-10-22" },
  })
})

test("un modo desconocido se rechaza", async () => {
  await assert.rejects(
    setBudgetPeriodMode(memoryRepo(), "ana", "weekly"),
    InvalidBudgetPeriodError
  )
})

test("corregir mayo mueve su fin y el inicio de junio; borrar vuelve al estimado", async () => {
  const deps = memoryRepo()
  await setBudgetPeriodMode(deps, "ana", "card_cycle")
  assert.deepEqual(await setCardClosing(deps, "ana", 2026, 5, "2026-05-20"), {
    date: "2026-05-20",
    estimated: false,
  })
  assert.equal((await rangeOf(deps, "ana", 2026, 5)).end, "2026-05-20")
  assert.equal((await rangeOf(deps, "ana", 2026, 6)).start, "2026-05-21")

  assert.deepEqual(await setCardClosing(deps, "ana", 2026, 5, null), {
    date: "2026-05-21",
    estimated: true,
  })
  assert.equal((await rangeOf(deps, "ana", 2026, 5)).end, "2026-05-21")
})

test("un cierre fuera del mes se rechaza y el anterior se mantiene", async () => {
  const deps = memoryRepo()
  await setCardClosing(deps, "ana", 2026, 5, "2026-05-20")
  await assert.rejects(
    setCardClosing(deps, "ana", 2026, 5, "2026-06-02"),
    InvalidBudgetPeriodError
  )
  await assert.rejects(
    setCardClosing(deps, "ana", 2026, 13, null),
    InvalidBudgetPeriodError
  )
  assert.deepEqual((await getBudgetPeriod(deps, "ana")).overrides, {
    "2026-05": "2026-05-20",
  })
})

type Ajustes = Awaited<ReturnType<typeof getBudgetPeriod>>

// Lo que hace una persona nunca puede notarse en la configuración de otra.
function restriccionesAjustes(antes: Ajustes, despues: Ajustes) {
  const errores = []
  if (antes.mode !== despues.mode) errores.push("Cambió el período de otra persona")
  if (!isDeepStrictEqual(antes.overrides, despues.overrides)) errores.push("Cambió el cierre de otra persona")
  return errores
}

test("Modelo · los ajustes de una persona no dependen de lo que cambia otra", () => {
  const antes: Ajustes = { mode: "calendar", overrides: {} }
  if (!isDeepStrictEqual(restriccionesAjustes(antes, { mode: "calendar", overrides: {} }), []))
    throw new Error("Seguir igual es lo correcto")
  if (!isDeepStrictEqual(
    restriccionesAjustes(antes, { mode: "card_cycle", overrides: { "2026-05": "2026-05-20" } }),
    ["Cambió el período de otra persona", "Cambió el cierre de otra persona"]
  )) throw new Error("Ver el cambio ajeno es una falla")
})

test("Cambiar el período o el cierre en una cuenta no cambia el de otra", async () => {
  const deps = memoryRepo()
  const antes = await getBudgetPeriod(deps, "luis")
  await setBudgetPeriodMode(deps, "ana", "card_cycle")
  await setCardClosing(deps, "ana", 2026, 5, "2026-05-20")
  const despues = await getBudgetPeriod(deps, "luis")
  assert.deepEqual(restriccionesAjustes(antes, despues), [])
  assert.equal((await rangeOf(deps, "ana", 2026, 5)).end, "2026-05-20")
})
