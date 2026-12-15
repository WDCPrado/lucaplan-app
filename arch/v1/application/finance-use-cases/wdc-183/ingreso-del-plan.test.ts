// WDC-183 · Ingreso del plan (3.5): suma de abonos `income` confirmados, no internos, del período y
// por moneda; y cambiarTipoAbono (ingreso ↔ reembolso), que lo mueve y arrastra el tope que sigue al
// ingreso. incomeOfPeriod vive en budget-formulas.ts y changeCreditKind en credit-kind-use-cases.ts
// (nombres que el contrato no fijaba).
// Corre con: node --test arch/v1/application/finance-use-cases/wdc-183/ingreso-del-plan.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import type { MonthlyBudget, Transaction } from "../../../domain/finance/finance.domain.ts"
import type { PeriodMode, PeriodRange } from "../../../../shared/billing-cycle.ts"
import { incomeOfPeriod } from "../budget-formulas.ts"
import { changeCreditKind } from "../credit-kind-use-cases.ts"
import { getBudgetView, getPreviousMonthDebt } from "../finance-read.ts"
import type { FollowIncomeDeps } from "../follow-income.ts"

const tx = (
  id: string,
  date: string,
  amount: number | Money,
  over: Partial<Transaction> = {}
): Transaction => ({
  id,
  userId: "u1",
  accountId: "corriente",
  categoryId: "sueldo",
  date: new Date(`${date}T00:00:00Z`),
  description: id,
  amount: typeof amount === "number" ? Money.of(amount, "CLP") : amount,
  direction: "credit",
  status: "confirmed",
  isInternal: false,
  externalId: null,
  origin: "statement",
  creditKind: "income",
  ...over,
})

// Se identifican a mano los ingresos del titular. Pesos CLP o centavos USD, sin redondeo.
type Abono = [id: string, fecha: string, moneda: CurrencyCode, unidades: number]
const noviembre = { start: "2026-11-01", end: "2026-11-30" }

function formulaIngreso(abonos: readonly Abono[], periodo: PeriodRange, moneda: CurrencyCode) {
  return abonos
    .filter(([, fecha, divisa]) => divisa === moneda && fecha >= periodo.start && fecha <= periodo.end)
    .reduce((total, [, , , unidades]) => total + unidades, 0)
}

test("Fórmula · el ingreso incluye ambos extremos del período y separa los pesos de los centavos de dólar", () => {
  const abonos: Abono[] = [
    ["previo", "2026-10-31", "CLP", 90],
    ["inicio", "2026-11-01", "CLP", 500],
    ["fin", "2026-11-30", "CLP", 200],
    ["usd", "2026-11-10", "USD", 125],
    ["posterior", "2026-12-01", "USD", 50],
  ]
  const pesos = formulaIngreso(abonos, noviembre, "CLP")
  if (pesos !== 700) throw new Error(`500 + 200 debían dar 700 CLP, dio ${pesos}`)
  const centavos = formulaIngreso(abonos, noviembre, "USD")
  if (centavos !== 125) throw new Error(`Solo entraban 125 centavos USD, dio ${centavos}`)
})

function abono([id, fecha, moneda, unidades]: Abono) {
  return tx(id, fecha, Money.fromMinor(unidades, moneda))
}

test("ingreso del período: suma los abonos de ingreso confirmados con fecha en el período (mes o ciclo), sin reembolsos, reversos, internos ni anulados, CLP y USD por separado", () => {
  const ingresos: Abono[] = [
    ["sueldo", "2026-11-05", "CLP", 1_500_000],
    ["ultimo-dia", "2026-11-30", "CLP", 200_000],
    ["primer-dia", "2026-11-01", "CLP", 100_000],
    ["octubre", "2026-10-31", "CLP", 300_000],
    ["diciembre", "2026-12-01", "CLP", 400_000],
    ["usd", "2026-11-14", "USD", 12_000],
    ["centavos-ciclo", "2026-10-31", "USD", 17],
  ]
  const txs = [
    ...ingresos.map(abono),
    tx("reembolso", "2026-11-08", 25_000, { creditKind: "reimbursement", categoryId: null }),
    tx("reverso", "2026-11-09", 12_000, { creditKind: "reversal", categoryId: null }),
    tx("traspaso", "2026-11-10", 50_000, { isInternal: true, creditKind: null, internalKind: "own_transfer", categoryId: null }),
    tx("giro-linea", "2026-11-11", 80_000, { isInternal: true, creditKind: null, internalKind: "overdraft_draw", categoryId: null }),
    tx("anulado", "2026-11-12", 70_000, { status: "reversed" }),
    tx("pendiente", "2026-11-13", 60_000, { status: "pending" }),
    tx("cargo", "2026-11-15", 9_000, { direction: "debit", creditKind: null, categoryId: "gasto" }),
  ]
  // Ciclo de facturación 26-oct → 25-nov: entra octubre 31, sale el 30 de noviembre.
  const ciclo = { start: "2026-10-26", end: "2026-11-25" }
  for (const periodo of [noviembre, ciclo]) {
    for (const moneda of ["CLP", "USD"] as const) {
      const esperado = formulaIngreso(ingresos, periodo, moneda)
      const real = incomeOfPeriod(txs, periodo, moneda)
      const caso = `${moneda} del ${periodo.start} al ${periodo.end}`
      assert.equal(real.currency, moneda, caso)
      assert.equal(Number(real.minor), esperado, caso)
      assert.equal(real.toMajor(), esperado / (moneda === "USD" ? 100 : 1), caso)
    }
  }
})

// Plan calendario de noviembre 2026 sin fuentes de ingreso: el ingreso sale solo de los abonos.
const TODAY = "2026-11-15"
type Row = MonthlyBudget & { mode: PeriodMode }

function fixture(txs: Transaction[], budgets: Row[]) {
  const categories = [
    { id: "sueldo", type: "income" },
    { id: "gasto", type: "expense" },
  ].map((c) => ({ ...c, userId: "u1", name: c.id, icon: null, color: null, description: null, paceEnabled: true }))
  const find = (mode: PeriodMode, year: number, month: number) =>
    budgets.findIndex((b) => b.mode === mode && b.year === year && b.month === month)
  const deps = {
    accounts: { async listByUser() { return [] } },
    categories: { async listByUser() { return categories }, async listLimitsByUser() { return [] } },
    transactions: {
      async listByUserPeriod(u: string, range: { start: string; end: string }) {
        return txs.filter((t) => {
          const d = t.date.toISOString().slice(0, 10)
          return t.userId === u && d >= range.start && d <= range.end
        })
      },
      async findById(id: string) {
        return txs.find((t) => t.id === id) ?? null
      },
      async setCreditKind(id: string, creditKind: Transaction["creditKind"]) {
        const i = txs.findIndex((t) => t.id === id)
        txs[i] = { ...txs[i], creditKind }
        return txs[i]
      },
    },
    monthlyBudgets: {
      async listByUser(_u: string, mode: PeriodMode) {
        return budgets.filter((b) => b.mode === mode).map((b) => ({ ...b }))
      },
      async setFollowingIncome(input: { mode: PeriodMode; userId: string; year: number; month: number; globalLimit: Money }) {
        const i = find(input.mode, input.year, input.month)
        if (i >= 0 && !budgets[i].followsIncome) return false
        const row: Row = { id: `w-${input.year}-${input.month}`, ...input, followsIncome: true }
        if (i >= 0) budgets[i] = row
        else budgets.push(row)
        return true
      },
    },
    exchangeRates: { async clpPerUsdAt() { return 950 } },
    budgetPeriod: { async get() { return { mode: "calendar", overrides: {} } } },
  } as unknown as FollowIncomeDeps
  const tope = () => budgets[find("calendar", 2026, 11)].globalLimit.toMajor()
  return { deps, txs, tope }
}

test("pasar un abono de ingreso a reembolso lo saca del ingreso del plan y el tope que sigue al ingreso baja solo; un cargo, un interno, un reverso o un abono ajeno no se reclasifican", async () => {
  const sueldo: Abono = ["sueldo", "2026-11-05", "CLP", 1_000_000]
  const transferencia: Abono = ["transf-juan", "2026-11-12", "CLP", 200_000]
  const f = fixture(
    [
      abono(sueldo),
      { ...abono(transferencia), description: "TRANSF DE JUAN PEREZ" },
      tx("reembolso", "2026-11-08", 50_000, { creditKind: "reimbursement", categoryId: null }),
      tx("cargo", "2026-11-09", 9_000, { direction: "debit", creditKind: null, categoryId: "gasto" }),
      tx("traspaso", "2026-11-10", 50_000, { isInternal: true, creditKind: null, internalKind: "own_transfer", categoryId: null }),
      tx("reverso", "2026-11-11", 12_000, { creditKind: "reversal", categoryId: null }),
      tx("ajeno", "2026-11-11", 30_000, { userId: "otro" }),
    ],
    [{ id: "mb1", userId: "u1", year: 2026, month: 11, globalLimit: Money.of(1_200_000, "CLP"), followsIncome: true, mode: "calendar" }]
  )
  // Antes: el reembolso ya no cuenta como ingreso.
  const esperado = formulaIngreso([sueldo, transferencia], noviembre, "CLP")
  const real = await getBudgetView(f.deps, "u1", 2026, 11)
  assert.equal(real.income, esperado, "ingreso CLP antes de reclasificar la transferencia")

  const sinTransferencia = formulaIngreso([sueldo], noviembre, "CLP")
  await changeCreditKind(f.deps, "u1", { transactionId: "transf-juan", creditKind: "reimbursement" }, { today: TODAY })
  assert.equal(f.txs.find((t) => t.id === "transf-juan")?.creditKind, "reimbursement")
  const despues = await getBudgetView(f.deps, "u1", 2026, 11)
  assert.equal(despues.income, sinTransferencia, "ingreso CLP tras el reembolso")
  assert.equal(f.tope(), sinTransferencia, "tope CLP tras el reembolso")

  for (const id of ["cargo", "traspaso", "reverso", "ajeno", "no-existe"])
    await assert.rejects(
      changeCreditKind(f.deps, "u1", { transactionId: id, creditKind: "reimbursement" }, { today: TODAY }),
      Error,
      `debía rechazar ${id}`
    )
  assert.equal(f.tope(), sinTransferencia, "tope CLP tras los rechazos")
})

// Fórmula cerrada: cada enlace resta su importe una vez a la compra y al ingreso.
// CLP enteros; no modifica el banco, el período ni el tope de categoría.
function netoReembolsado(bruto: number, reembolso: number) { return bruto - reembolso }

test("Fórmula · un reembolso parcial conserva el resto del abono y reduce el gasto original", () => {
  const gasto = netoReembolsado(90001, 20001)
  if (gasto !== 70000) throw new Error("La compra neta debía quedar en 70000 CLP")
  const abono = netoReembolsado(30002, 20001)
  if (abono !== 10001) throw new Error("El resto de ingreso debía quedar en 10001 CLP")
})

test("Un reembolso posterior reduce el déficit de la compra y solo el resto del abono es ingreso", async () => {
  for (const reembolso of [1, 20000, 20001, 30001, 30002]) {
    const compra = tx("compra", "2026-11-06", 90001, { direction: "debit", creditKind: null, categoryId: "gasto" })
    const deposito = tx("deposito", "2026-12-01", 30002)
    const { deps } = fixture([compra, deposito], [])
    const tope = { id: "tope", categoryId: "gasto", year: 2026, month: 11, limit: Money.of(50003, "CLP") }
    const conReembolso = { ...deps,
      categories: { ...deps.categories, async listLimitsByUser() { return [tope] } },
      reimbursements: {
        async listForTransactions(userId: string, ids: string[]) {
          return userId === "u1" && ids.some(id => id === "compra" || id === "deposito")
            ? [{ expenseId: "compra", creditId: "deposito", amount: reembolso }]
            : []
        },
      },
    }
    const gasto = netoReembolsado(90001, reembolso)
    const ingreso = netoReembolsado(30002, reembolso)
    const noviembre = await getBudgetView(conReembolso, "u1", 2026, 11, { today: "2026-12-02" })
    const diciembre = await getBudgetView(conReembolso, "u1", 2026, 12, { today: "2026-12-02" })
    const deuda = await getPreviousMonthDebt(conReembolso, "u1", 2026, 12, "2026-12-02")
    assert.equal(deuda, gasto)
    assert.equal(noviembre.spent, gasto)
    assert.equal(diciembre.income, ingreso)
    assert.equal(noviembre.income, 0)
    assert.equal(diciembre.spent, 0)
    assert.equal(noviembre.categories.find(c => c.id === "gasto")?.limit, 50003)
    assert.equal(diciembre.categories.find(c => c.id === "gasto")?.limit, 50003)
    assert.equal(compra.amount.toMajor(), 90001)
    assert.equal(deposito.amount.toMajor(), 30002)
    const lookup = conReembolso.reimbursements.listForTransactions
    assert.deepEqual(await lookup("u1", []), [])
    assert.deepEqual(await lookup("u1", ["ajeno"]), [])
    assert.deepEqual(await lookup("otro", ["compra", "deposito"]), [])
    for (const id of ["compra", "deposito"]) {
      assert.deepEqual(await lookup("u1", [id]), [{ expenseId: "compra", creditId: "deposito", amount: reembolso }])
    }
  }
})
