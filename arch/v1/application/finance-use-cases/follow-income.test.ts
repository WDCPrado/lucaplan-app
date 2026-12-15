// El tope global sigue al ingreso (WDC-178): con la marca `followsIncome` (o sin tope) sigue al
// total del plan; sin la marca no se toca; solo el período en curso; con déficit usa ingreso − déficit.
// Corre con: node --test arch/v1/application/finance-use-cases/follow-income.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { Money } from "../../domain/finance/money.ts"
import type { MonthlyBudget, Transaction } from "../../domain/finance/finance.domain.ts"
import type { PeriodMode } from "../../../shared/billing-cycle.ts"
import { alignGlobalLimits, followIncome, setMonthlyBudgetFollowing, type FollowIncomeDeps } from "./follow-income.ts"
import type { IncomeSource } from "../../domain/finance/income-source.domain.ts"

const TODAY = "2026-10-15" // calendario: período en curso = octubre 2026
const SUELDO_CLP = 1_000_000

const tx = (id: string, date: string, amount: number, over: Partial<Transaction> = {}): Transaction => ({
  id, userId: "u1", accountId: "a1", categoryId: "sueldo", date: new Date(`${date}T00:00:00Z`),
  description: id, amount: Money.of(amount, "CLP"), direction: "credit", status: "confirmed",
  isInternal: false, externalId: null, origin: "statement", creditKind: "income", ...over,
})

type Row = MonthlyBudget & { mode: PeriodMode }
type Seed = { year: number; month: number; limit: number; follows: boolean; mode?: PeriodMode }

// Sueldo de 1.000.000 que llega el 5 de cada mes de 2026 (abono de ingreso de la cartola).
function fixture(budgets: Seed[], extra: Transaction[] = []) {
  const txs = [
    ...Array.from({ length: 12 }, (_, i) =>
      tx(`sueldo-${i + 1}`, `2026-${String(i + 1).padStart(2, "0")}-05`, SUELDO_CLP)),
    ...extra,
  ]
  const stored: Row[] = budgets.map((b, i) => ({
    id: `mb${i}`, userId: "u1", year: b.year, month: b.month, globalLimit: Money.of(b.limit, "CLP"),
    followsIncome: b.follows, mode: b.mode ?? "calendar",
  }))
  const writes: Array<{ mode: PeriodMode; year: number; month: number; limit: number }> = []
  const attempts: typeof writes = []
  const find = (mode: PeriodMode, year: number, month: number) =>
    stored.findIndex((b) => b.mode === mode && b.year === year && b.month === month)
  const categories = [
    { id: "sueldo", type: "income" },
    { id: "gasto", type: "expense" },
  ].map((c) => ({ ...c, userId: "u1", name: c.id, icon: null, color: null, description: null, paceEnabled: true }))
  const monthlyBudgets = {
    async listByUser(_u: string, mode: PeriodMode): Promise<Row[]> {
      return stored.filter((b) => b.mode === mode).map((b) => ({ ...b }))
    },
    // Solo lo usa «Igualar al ingreso» (setMonthlyBudgetFollowing); el seguimiento escribe con setFollowingIncome.
    async set(input: Omit<Row, "id">) {
      const i = find(input.mode, input.year, input.month)
      const row: Row = { id: `s${i}`, ...input }
      if (i >= 0) stored[i] = row
      else stored.push(row)
      return { ...row }
    },
    // Igual que el repo real: nunca pisa una fila sin la marca.
    async setFollowingIncome(input: { mode: PeriodMode; userId: string; year: number; month: number; globalLimit: Money }) {
      attempts.push({ mode: input.mode, year: input.year, month: input.month, limit: input.globalLimit.toMajor() })
      const i = find(input.mode, input.year, input.month)
      if (i >= 0 && !stored[i].followsIncome) return false
      const row: Row = { id: `w${writes.length}`, userId: input.userId, year: input.year, month: input.month,
        globalLimit: input.globalLimit, followsIncome: true, mode: input.mode }
      if (i >= 0) stored[i] = row
      else stored.push(row)
      writes.push({ mode: input.mode, year: input.year, month: input.month, limit: input.globalLimit.toMajor() })
      return true
    },
  }
  const deps = {
    accounts: { async listByUser() { return [] } },
    categories: { async listByUser() { return categories }, async listLimitsByUser() { return [] } },
    transactions: {
      async listByUserPeriod(_u: string, range: { start: string; end: string }) {
        return txs.filter((t) => { const d = t.date.toISOString().slice(0, 10); return d >= range.start && d <= range.end })
      },
    },
    monthlyBudgets,
    exchangeRates: { async clpPerUsdAt() { return 950 } },
    budgetPeriod: { async get() { return { mode: "calendar", overrides: {} } } },
  } as unknown as FollowIncomeDeps
  const run = (mutate: () => Promise<unknown>, allModes = true) =>
    followIncome(deps, "u1", mutate, { allModes, today: TODAY })
  const add = (t: Transaction) => async () => { txs.push(t) }
  const abono = (date: string, amount: number) => add(tx(`abono-${date}-${amount}`, date, amount))
  const row = (year: number, month: number, mode: PeriodMode = "calendar") => stored[find(mode, year, month)]
  return { writes, attempts, run, add, abono, row, stored, monthlyBudgets, deps }
}

// Pesos CLP enteros. Del saldo anterior solo se arrastra la parte negativa.
function formulaTope(
  ingresos: number[],
  vigente: number | null,
  { anterior, manual }: { anterior?: { ingreso: number; gasto: number }; manual?: boolean } = {}
) {
  const saldo = anterior ? anterior.ingreso - anterior.gasto : 0
  const reparto = ingresos.reduce((suma, ingreso) => suma + ingreso, Math.min(0, saldo))
  return manual || reparto <= 0 ? vigente : reparto
}

test("Fórmula · el tope automático descuenta el déficit anterior y conserva el límite si no queda dinero o es manual", () => {
  const anterior = { ingreso: 800, gasto: 1_000 }
  const automatico = formulaTope([500, 100], 350, { anterior })
  if (automatico !== 400) throw new Error(`500 + 100 − 200 debían dar 400 CLP, dio ${automatico}`)
  const manual = formulaTope([500, 100], 350, { anterior, manual: true })
  if (manual !== 350) throw new Error(`El tope manual debía seguir en 350 CLP, dio ${manual}`)
  const agotado = formulaTope([200], 350, { anterior })
  if (agotado !== 350) throw new Error(`Con reparto cero debía conservar 350 CLP, dio ${agotado}`)
  const superavit = formulaTope([500], null, { anterior: { ingreso: 800, gasto: 700 } })
  if (superavit !== 500) throw new Error(`Sin déficit solo contaban los 500 CLP actuales, dio ${superavit}`)
})

// Decisiones: conservar o escribir el tope. La igualdad de balance es una fórmula cerrada;
// las guardas de escritura forman una tabla de decisión independiente, sin objetivo.
function restriccionesTope(entrada: { vigente: number; manual: boolean; reparto: number }, salida: { globalLimit: Pick<Money, "minor"> }, escrituras: number) {
  const errores: string[] = []
  if (entrada.manual || entrada.reparto <= 0 || entrada.vigente === entrada.reparto) {
    if (escrituras !== 0) errores.push("No se escribe un tope manual, agotado o ya actualizado")
    if (Number(salida.globalLimit.minor) !== entrada.vigente) errores.push("Se conserva el tope vigente")
  } else {
    if (escrituras !== 1) errores.push("El nuevo reparto positivo actualiza una vez el tope automático")
    if (Number(salida.globalLimit.minor) !== entrada.reparto) errores.push("El tope automático conserva el balance ingreso menos déficit")
  }
  return errores
}

test("Modelo · guardas del seguimiento del tope", () => {
  const entrada = { vigente: 350, manual: true, reparto: 400 }
  if (!isDeepStrictEqual(restriccionesTope(entrada, { globalLimit: { minor: BigInt(350) } }, 0), [])) throw new Error("Tope manual válido rechazado")
  if (!isDeepStrictEqual(restriccionesTope(entrada, { globalLimit: { minor: BigInt(350) } }, 1),
    ["No se escribe un tope manual, agotado o ya actualizado"])) throw new Error("Escritura manual no detectada")
})

test("tope con la marca + abono nuevo → sigue al nuevo total", async () => {
  const f = fixture([{ year: 2026, month: 10, limit: 1_000_000, follows: true }])
  const esperado = formulaTope([SUELDO_CLP, 200_000], 1_000_000)
  const { seed } = await f.run(f.abono("2026-10-12", 200_000))
  const real = f.row(2026, 10).globalLimit.toMajor()
  assert.equal(real, esperado, "sueldo y abono de 200.000 CLP")
  assert.deepEqual(f.writes, [{ mode: "calendar", year: 2026, month: 10, limit: esperado }])
  assert.deepEqual(seed, { seeded: true, total: esperado })
})

test("tope con la marca heredado de un mes anterior, aunque no calce con el total de este mes, sigue", async () => {
  // Agosto se igualó a 900.000; octubre ya tenía un extra de 150.000, así que su total era otro.
  const f = fixture([{ year: 2026, month: 8, limit: 900_000, follows: true }], [tx("extra", "2026-10-02", 150_000)])
  const esperado = formulaTope([SUELDO_CLP, 150_000, 200_000], 900_000)
  const real = await f.run(f.abono("2026-10-12", 200_000))
  assert.equal(real.seed?.total, esperado, "tope heredado de agosto y dos extras en octubre")
  assert.deepEqual(f.writes, [{ mode: "calendar", year: 2026, month: 10, limit: esperado }])
  assert.equal(f.row(2026, 8).globalLimit.toMajor(), 900_000) // el mes pasado no cambia
})

test("tope sin la marca (fijado a mano) → no se toca", async () => {
  const f = fixture([{ year: 2026, month: 10, limit: 1_000_000, follows: false }])
  const esperado = formulaTope([SUELDO_CLP, 200_000], 1_000_000, { manual: true })
  const { seed } = await f.run(f.abono("2026-10-12", 200_000))
  const real = f.row(2026, 10).globalLimit.toMajor()
  assert.equal(real, esperado, "tope manual con abono de 200.000 CLP")
  assert.deepEqual(f.writes, [])
  assert.deepEqual(seed, { seeded: false, total: esperado })
  assert.deepEqual(f.attempts, [], "El tope ya manual no debe llegar al repositorio")
})

test("desactivar el ajuste congela el tope; reactivarlo aplica el ingreso menos déficit sin modificar ingresos", async () => {
  const anterior = { ingreso: SUELDO_CLP, gasto: 1_100_000 }
  const f = fixture(
    [{ year: 2026, month: 10, limit: 900_000, follows: true }],
    [tx("gasto-sep", "2026-09-20", anterior.gasto, { direction: "debit", categoryId: "gasto" })]
  )
  await setMonthlyBudgetFollowing(f.deps, "u1",
    { year: 2026, month: 10, globalLimit: 850_000, followIncome: false }, { today: TODAY })
  assert.equal(f.row(2026, 10).followsIncome, false)
  const ingresos = [SUELDO_CLP, 200_000]
  const esperado = formulaTope(ingresos, 850_000, { anterior, manual: true })
  const real = await f.run(f.abono("2026-10-12", 200_000))
  assert.equal(real.seed?.total, esperado, "ajuste desactivado")
  assert.equal(f.row(2026, 10).globalLimit.toMajor(), esperado)

  const reactivado = formulaTope(ingresos, 850_000, { anterior })
  const saved = await setMonthlyBudgetFollowing(f.deps, "u1",
    { year: 2026, month: 10, globalLimit: 850_000, followIncome: true }, { today: TODAY })
  assert.equal(saved.globalLimit.toMajor(), reactivado, "ajuste reactivado con déficit de septiembre")
  assert.equal(f.row(2026, 10).followsIncome, true)
  const conExtra = formulaTope([...ingresos, 100_000], reactivado, { anterior })
  await f.run(f.abono("2026-10-13", 100_000))
  assert.equal(f.row(2026, 10).globalLimit.toMajor(), conExtra, "segundo abono tras reactivar")
})

test("sin tope → se fija con el total del plan y queda con la marca", async () => {
  const f = fixture([])
  const esperado = formulaTope([SUELDO_CLP, 200_000], null)
  const real = await f.run(f.abono("2026-10-12", 200_000))
  assert.equal(real.seed?.total, esperado, "primer tope con abono de 200.000 CLP")
  assert.deepEqual(f.writes, [{ mode: "calendar", year: 2026, month: 10, limit: esperado }])
  assert.equal(f.row(2026, 10).followsIncome, true)
  assert.equal(real.seed?.seeded, true)
})

test("el total baja a 0 con la marca → no escribe 0, y al volver el ingreso sí sigue", async () => {
  const f = fixture([{ year: 2026, month: 10, limit: 1_000_000, follows: true }])
  // Gasto de 2.500.000 en septiembre: el déficit de 1.500.000 se come el ingreso de octubre.
  const anterior = { ingreso: SUELDO_CLP, gasto: 2_500_000 }
  const esperado = formulaTope([SUELDO_CLP], 1_000_000, { anterior })
  const real = await f.run(f.add(tx("gasto-sep", "2026-09-20", anterior.gasto, { direction: "debit", categoryId: "gasto" })))
  assert.equal(real.seed?.total, esperado, "el déficit supera el sueldo")
  assert.equal(f.row(2026, 10).globalLimit.toMajor(), esperado)
  assert.equal(f.row(2026, 10).followsIncome, true)
  assert.equal(f.writes.length, 0)
  const recuperado = formulaTope([SUELDO_CLP, 2_000_000], esperado, { anterior })
  await f.run(f.abono("2026-10-12", 2_000_000))
  assert.equal(f.row(2026, 10).globalLimit.toMajor(), recuperado, "el nuevo ingreso cubre el déficit")
  assert.deepEqual(f.writes.map((w) => w.limit), [recuperado])
})

test("Igualar con un número viejo: en el período en curso queda el total real; en otro, lo enviado", async () => {
  const f = fixture([], [tx("extra", "2026-10-02", 150_000)])
  const esperado = formulaTope([SUELDO_CLP, 150_000], 1_000_000)
  const real = await setMonthlyBudgetFollowing(f.deps, "u1",
    { year: 2026, month: 10, globalLimit: 1_000_000, followIncome: true }, { today: TODAY })
  assert.equal(real.globalLimit.toMajor(), esperado, "octubre ya recibió 150.000 CLP adicionales")
  assert.equal(f.row(2026, 10).globalLimit.toMajor(), esperado)
  assert.equal(f.row(2026, 10).followsIncome, true)
  await setMonthlyBudgetFollowing(f.deps, "u1",
    { year: 2026, month: 11, globalLimit: 1_000_000, followIncome: true }, { today: TODAY })
  assert.equal(f.row(2026, 11).globalLimit.toMajor(), 1_000_000)
})

test("un tope a mano que llega entre la lectura y la escritura no se pisa", async () => {
  const f = fixture([{ year: 2026, month: 10, limit: 1_000_000, follows: true }])
  const list = f.monthlyBudgets.listByUser
  f.monthlyBudgets.listByUser = async (u, mode) => {
    const snapshot = await list(u, mode)
    // Otra pestaña guarda 777.000 a mano justo después de que el seguimiento leyó.
    const i = f.stored.findIndex((b) => b.mode === mode && b.year === 2026 && b.month === 10)
    if (i >= 0) f.stored[i] = { ...f.stored[i], globalLimit: Money.of(777_000, "CLP"), followsIncome: false }
    return snapshot
  }
  const { seed } = await f.run(f.abono("2026-10-12", 200_000))
  assert.equal(f.row(2026, 10).globalLimit.toMajor(), 777_000)
  assert.equal(f.row(2026, 10).followsIncome, false)
  assert.equal(seed?.seeded, false)
})

test("un abono de un período pasado no toca el tope de ese período ni el del curso", async () => {
  const f = fixture([
    { year: 2026, month: 9, limit: 1_000_000, follows: true },
    { year: 2026, month: 10, limit: 1_000_000, follows: true },
  ])
  // Septiembre gana ingreso; sin gastos su déficit sigue en 0, así que octubre no se mueve.
  const anterior = { ingreso: SUELDO_CLP + 300_000, gasto: 0 }
  const esperado = formulaTope([SUELDO_CLP], 1_000_000, { anterior })
  const real = await f.run(f.abono("2026-09-10", 300_000))
  assert.equal(real.seed?.total, esperado, "el superávit de septiembre no se suma en octubre")
  assert.deepEqual(f.writes, [])
})

test("con déficit del período anterior usa ingreso − déficit", async () => {
  // Septiembre: 1.000.000 de ingreso y 1.100.000 de gasto → déficit 100.000.
  const anterior = { ingreso: SUELDO_CLP, gasto: 1_100_000 }
  const f = fixture(
    [{ year: 2026, month: 10, limit: 900_000, follows: true }],
    [tx("gasto-sep", "2026-09-20", anterior.gasto, { direction: "debit", categoryId: "gasto" })]
  )
  const esperado = formulaTope([SUELDO_CLP, 200_000], 900_000, { anterior })
  const { seed } = await f.run(f.abono("2026-10-12", 200_000))
  const real = f.row(2026, 10).globalLimit.toMajor()
  assert.equal(real, esperado, "abono de 200.000 CLP y déficit de septiembre")
  assert.deepEqual(f.writes, [{ mode: "calendar", year: 2026, month: 10, limit: esperado }])
  assert.deepEqual(seed, { seeded: true, total: esperado })
})

test("el otro modo sin tope no recibe uno", async () => {
  const f = fixture([])
  const esperado = formulaTope([SUELDO_CLP, 200_000], null)
  const real = await f.run(f.abono("2026-10-12", 200_000))
  assert.equal(real.seed?.total, esperado, "solo se ajusta el modo calendario")
  assert.ok(f.writes.every((w) => w.mode === "calendar"))
})

test("si el otro modo falla, el resultado del modo de la vista se devuelve igual", async () => {
  const f = fixture([
    { year: 2026, month: 10, limit: 1_000_000, follows: true },
    { year: 2026, month: 1, limit: 5, follows: true, mode: "card_cycle" },
  ])
  const list = f.monthlyBudgets.listByUser
  f.monthlyBudgets.listByUser = async (u, mode) => {
    if (mode === "card_cycle") throw new Error("db caída")
    return list(u, mode)
  }
  const original = console.error
  console.error = () => {}
  try {
    const { seed } = await f.run(f.abono("2026-10-12", 200_000))
    assert.deepEqual(restriccionesTope({ vigente: 1_000_000, manual: false, reparto: 1_200_000 },
      f.row(2026, 10), f.attempts.length), [])
    assert.deepEqual(seed, { seeded: true, total: 1_200_000 })
  } finally {
    console.error = original
  }
})

test("un error de la escritura se propaga y no se sigue", async () => {
  const f = fixture([{ year: 2026, month: 10, limit: 1_000_000, follows: true }])
  let calls = 0
  await assert.rejects(f.run(async () => { calls++; throw new Error("rechazada") }), /rechazada/)
  assert.equal(calls, 1)
  assert.deepEqual(f.writes, [])
})

// WDC-186 · el cron del inicio de período: noviembre empieza sin movimientos y el plan ya conoce el
// sueldo programado (1.500.000 esperados el 5), así que el tope que sigue queda en ese total.
test("cron al empezar el período: sigue el tope con la marca; el manual y el que no tiene tope no se tocan", async () => {
  const programado = 1_500_000
  const rows: Row[] = [
    { id: "a", userId: "sigue", year: 2026, month: 10, globalLimit: Money.of(1_000_000, "CLP"), followsIncome: true, mode: "calendar" },
    { id: "b", userId: "manual", year: 2026, month: 10, globalLimit: Money.of(800_000, "CLP"), followsIncome: false, mode: "calendar" },
  ]
  const sueldo = (userId: string): IncomeSource => ({
    id: `sueldo-${userId}`, userId, name: "Sueldo", categoryId: "sueldo", currency: "CLP",
    amount: Money.of(programado, "CLP"), dayOfMonth: 5, startsOn: "2026-01-01", endsOn: null, amounts: [],
  })
  const deps = {
    accounts: { async listByUser() { return [] } },
    categories: {
      async listByUser(userId: string) {
        return [{ id: "sueldo", type: "income", userId, name: "sueldo", icon: null, color: null, description: null, paceEnabled: true }]
      },
      async listLimitsByUser() { return [] },
    },
    transactions: { async listByUserPeriod() { return [] } },
    incomeSources: { async listByUser(userId: string) { return [sueldo(userId)] } },
    monthlyBudgets: {
      async listByUser(userId: string, mode: PeriodMode) {
        return rows.filter((r) => r.userId === userId && r.mode === mode).map((r) => ({ ...r }))
      },
      async setFollowingIncome(input: { mode: PeriodMode; userId: string; year: number; month: number; globalLimit: Money }) {
        const i = rows.findIndex((r) => r.userId === input.userId && r.mode === input.mode && r.year === input.year && r.month === input.month)
        if (i >= 0 && !rows[i].followsIncome) return false
        const row: Row = { id: `w${rows.length}`, ...input, followsIncome: true }
        if (i >= 0) rows[i] = row
        else rows.push(row)
        return true
      },
    },
    exchangeRates: { async clpPerUsdAt() { return 950 } },
    budgetPeriod: { async get() { return { mode: "calendar", overrides: {} } } },
  } as unknown as FollowIncomeDeps
  const limit = (userId: string, month: number) =>
    rows.find((r) => r.userId === userId && r.year === 2026 && r.month === month)?.globalLimit.toMajor()

  const esperado = formulaTope([programado], 1_000_000)
  const manual = formulaTope([programado], 800_000, { manual: true })
  const out = await alignGlobalLimits(deps, ["sigue", "manual", "sin"], { today: "2026-11-01" })
  const real = limit("sigue", 11)

  assert.deepEqual(out, { users: 1, adjusted: 1 })
  assert.equal(real, esperado, "noviembre sin movimientos y sueldo programado")
  assert.equal(limit("sigue", 10), 1_000_000) // el período anterior no se pisa
  assert.equal(limit("manual", 11), undefined)
  assert.equal(limit("manual", 10), manual)
  assert.ok(!rows.some((r) => r.userId === "sin"))
  assert.ok(!rows.some((r) => r.mode === "card_cycle")) // el otro modo sin tope no recibe uno
})

test("El déficit realizado cruza cero sin trasladar superávit ni modificar topes manuales", async () => {
  for (const gasto of [0, 999_999, 1_000_000, 1_000_001, 1_999_999, 2_000_000, 2_000_001])
    for (const manual of [false, true]) {
      const f = fixture([{ year: 2026, month: 10, limit: 777_001, follows: !manual }],
        [tx("septiembre", "2026-09-20", gasto, { direction: "debit", categoryId: null })])
      await f.run(async () => {})
      const deficit = gasto > SUELDO_CLP ? gasto - SUELDO_CLP : 0
      assert.deepEqual(restriccionesTope({ vigente: 777_001, manual, reparto: SUELDO_CLP - deficit },
        f.row(2026, 10), f.attempts.length), [], JSON.stringify({ gasto, manual }))
    }
})
