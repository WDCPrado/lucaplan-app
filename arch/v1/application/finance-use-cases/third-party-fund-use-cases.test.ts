import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import type { PeriodMode, PeriodRange } from "../../../shared/billing-cycle.ts"
import {
  NotOwnerError,
  type Account,
  type AccountType,
  type BalanceBucket,
  type Transaction,
} from "../../domain/finance/finance.domain.ts"
import type { IncomeSource } from "../../domain/finance/income-source.domain.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import {
  ThirdPartyFundNotFoundError,
  type MovementClassification,
  type ThirdPartyEntry,
  type ThirdPartyFund,
  type ThirdPartyFundRepository,
  type ThirdPartyFundTx,
  type ThirdPartyMovement,
} from "../../domain/finance/third-party-fund.domain.ts"
import { inRange } from "./budget-formulas.ts"
import { getBudgetView, getCurrentLiquidity, getMonthlySummary } from "./finance-read.ts"
import { currencyPositions } from "./financial-position.ts"
import { netBudgetTransactions } from "./net-budget-transactions.ts"
import {
  classifyThirdPartyMovement,
  getMovementThirdParty,
  getThirdPartyFund,
  listThirdPartyFunds,
  registerThirdPartyDeposit,
  spendThirdPartyFund,
  voidThirdPartyEntry,
  type RegisterThirdPartyInput,
} from "./third-party-fund-use-cases.ts"

const HOY = "2026-12-30"

const cuenta = (id: string, saldo = 0, over: Partial<Account> = {}): Account => ({
  id,
  userId: "u1",
  bankId: "b1",
  name: id,
  accountType: "checking",
  currency: "CLP",
  balance: Money.of(saldo, over.currency ?? "CLP"),
  color: null,
  cardLast4: null,
  provider: "manual",
  externalId: null,
  reconciledUntil: null,
  ...over,
})

const movimiento = (
  id: string,
  monto: number,
  over: Partial<Omit<ThirdPartyMovement, "amount">> & { currency?: CurrencyCode } = {}
): ThirdPartyMovement => {
  const { currency = "CLP", ...resto } = over
  return {
    id,
    userId: "u1",
    accountId: "corriente",
    date: "2026-12-10",
    description: `Transferencia ${id}`,
    amount: Money.of(monto, currency),
    direction: "credit",
    status: "confirmed",
    isInternal: false,
    internalKind: null,
    origin: "statement",
    creditKind: over.direction === "debit" ? null : "income",
    categoryId: null,
    incomeSourceId: null,
    reviewed: false,
    recurring: false,
    installment: false,
    reimbursed: Money.zero(currency),
    ...resto,
  }
}
const cargo = (id: string, monto: number, over: Parameters<typeof movimiento>[2] = {}) =>
  movimiento(id, monto, { direction: "debit", ...over })

type Guardado = Omit<ThirdPartyEntry, "origin"> & { userId: string; previous: MovementClassification | null }
type Estado = {
  movimientos: ThirdPartyMovement[]
  fondos: Omit<ThirdPartyFund, "entries">[]
  registros: Guardado[]
  comprobantes: { accountId: string; key: string; transactionId: string }[]
}

function mundo(cuentas: Account[], movimientos: ThirdPartyMovement[] = [], buckets: BalanceBucket[] = []) {
  let estado: Estado = { movimientos, fondos: [], registros: [], comprobantes: [] }
  let serie = 0
  const falla = { alAnotar: false }
  const nuevoId = (tipo: string) => `${tipo}-${++serie}`
  const conOrigen = (registro: Guardado): ThirdPartyEntry => ({
    ...registro,
    origin: estado.movimientos.find((m) => m.id === registro.transactionId)?.origin ?? null,
  })
  const conRegistros = (f: Omit<ThirdPartyFund, "entries">): ThirdPartyFund => ({
    ...f,
    entries: estado.registros.filter((r) => r.fundId === f.id).map(conOrigen),
  })
  const cambiar = (id: string, cambio: Partial<ThirdPartyMovement>) => {
    estado = { ...estado, movimientos: estado.movimientos.map((m) => (m.id === id ? { ...m, ...cambio } : m)) }
  }
  const tx: ThirdPartyFundTx = {
    findMovement: async (userId, id) => estado.movimientos.find((m) => m.id === id && m.userId === userId) ?? null,
    findAccount: async (userId, id) => {
      const a = cuentas.find((c) => c.id === id && c.userId === userId)
      return a ? { id, userId, accountType: a.accountType, currency: a.currency, active: !a.hidden } : null
    },
    findReceipt: async (accountId, key) => {
      const c = estado.comprobantes.find((x) => x.accountId === accountId && x.key === key)
      if (!c) return null
      const r = estado.registros.find((x) => x.transactionId === c.transactionId && !x.voidedAt)
      return { transactionId: c.transactionId, entry: r ? conOrigen(r) : null, recordedDate: r?.date ?? null }
    },
    hasSimilarCredit: async (accountId, amount, date) =>
      estado.movimientos.some(
        (m) =>
          m.accountId === accountId && m.direction === "credit" && m.status === "confirmed" &&
          m.amount.currency === amount.currency && m.amount.compare(amount) === 0 &&
          Math.abs(Date.parse(m.date) - Date.parse(date)) <= 5 * 86_400_000
      ),
    createReceipt: async (input) => {
      const m = movimiento(nuevoId("abono"), 0, {
        userId: input.userId, accountId: input.accountId, date: input.date,
        description: input.description, origin: "receipt", reviewed: true,
      })
      const nuevo = { ...m, amount: input.amount }
      estado = {
        ...estado,
        movimientos: [...estado.movimientos, nuevo],
        comprobantes: [...estado.comprobantes, { accountId: input.accountId, key: input.key, transactionId: m.id }],
      }
      return nuevo
    },
    listFunds: async (userId, accountId) =>
      estado.fondos.filter((f) => f.userId === userId && f.accountId === accountId).map(conRegistros),
    findFund: async (userId, id) => {
      const f = estado.fondos.find((x) => x.id === id && x.userId === userId)
      return f ? conRegistros(f) : null
    },
    createFund: async (input) => {
      const f = { ...input, id: nuevoId("fondo"), createdAt: new Date("2026-12-10T12:00:00Z") }
      estado = { ...estado, fondos: [...estado.fondos, f] }
      return { ...f, entries: [] }
    },
    addEntry: async (input) => {
      if (falla.alAnotar) throw new Error("se cayó la base")
      const r: Guardado = {
        ...input, id: nuevoId("registro"), createdAt: new Date("2026-12-10T12:00:00Z"), voidedAt: null, voidReason: null,
      }
      estado = { ...estado, registros: [...estado.registros, r] }
      cambiar(input.transactionId, {
        isInternal: true, internalKind: "third_party", creditKind: null, categoryId: null, incomeSourceId: null, reviewed: true,
      })
      return conOrigen(r)
    },
    voidEntry: async (userId, entry, reason) => {
      const r = estado.registros.find((x) => x.id === entry.id && x.userId === userId)
      if (!r || r.voidedAt) throw new Error("registro ajeno o ya quitado")
      estado = {
        ...estado,
        registros: estado.registros.map((x) =>
          x.id === r.id ? { ...x, voidedAt: new Date("2026-12-20T12:00:00Z"), voidReason: reason } : x
        ),
        comprobantes: estado.comprobantes.filter((c) => c.transactionId !== r.transactionId),
      }
      const comprobante = estado.movimientos.find((m) => m.id === r.transactionId)?.origin === "receipt"
      cambiar(r.transactionId!, {
        isInternal: false, internalKind: null, ...r.previous, ...(comprobante && { status: "reversed" as const }),
      })
    },
  }
  const thirdPartyFunds: ThirdPartyFundRepository = {
    listByUser: async (userId) => estado.fondos.filter((f) => f.userId === userId).map(conRegistros),
    findMovement: tx.findMovement,
    transaction: async (work) => {
      const antes = estado
      try {
        return await work(tx)
      } catch (error) {
        estado = antes
        throw error
      }
    },
  }
  const deps = {
    thirdPartyFunds,
    accounts: { listByUser: async (userId: string) => cuentas.filter((c) => c.userId === userId) },
    banks: { listByUser: async () => [{ id: "b1", name: "Banco" }] },
    balanceBuckets: { listByUser: async (userId: string) => buckets.filter((b) => b.userId === userId) },
  } as unknown as Parameters<typeof listThirdPartyFunds>[0]
  return {
    deps,
    falla,
    estado: () => estado,
    agregar: (m: ThirdPartyMovement) => { estado = { ...estado, movimientos: [...estado.movimientos, m] } },
    movimiento: (id: string) => estado.movimientos.find((m) => m.id === id)!,
  }
}
type Mundo = ReturnType<typeof mundo>

const VIAJE = { party: "Ana Pérez", purpose: "Viaje" }
const clasificar = (
  m: Mundo,
  transactionId: string,
  destino: { fundId?: string; party?: string; purpose?: string } = VIAJE,
  userId = "u1"
) => classifyThirdPartyMovement(m.deps, userId, { transactionId, evidence: "comprobante", ...destino }, "app")
const quitar = (m: Mundo, entryId: string, reason = "me equivoqué", userId = "u1") =>
  voidThirdPartyEntry(m.deps, userId, { entryId, reason })
const abono = (over: Partial<RegisterThirdPartyInput> = {}): RegisterThirdPartyInput => ({
  accountId: "corriente",
  date: "2026-12-28",
  amount: 100_000,
  currency: "CLP",
  description: "Transferencia de Ana",
  evidence: "comprobante 123",
  reference: "TEF-123",
  ...VIAJE,
  ...over,
})
const registrar = (m: Mundo, over: Partial<RegisterThirdPartyInput> = {}, userId = "u1") =>
  registerThirdPartyDeposit(m.deps, userId, abono(over), "assistant", HOY)
const intentar = async (m: Mundo, accion: () => Promise<unknown>) => {
  const antes = m.estado()
  const error = await accion().then(() => null, (e: Error) => e.name)
  return { error, guardado: !isDeepStrictEqual(m.estado(), antes) }
}

const bucket = (kind: BalanceBucket["kind"], limite: number, usado: number, disponible: number): BalanceBucket => ({
  id: kind,
  userId: "u1",
  accountId: "corriente",
  cardId: null,
  kind,
  currency: "CLP",
  limitAmount: Money.of(limite, "CLP"),
  used: Money.of(usado, "CLP"),
  available: Money.of(disponible, "CLP"),
  asOf: null,
})

type Caja = { banco: number; sinReflejar: number; custodia: number; propia: number; faltante: number }
function restriccionesCuenta(entrada: { banco: number; sinReflejar: number; custodia: number }, salida: Caja) {
  const errores: string[] = []
  if (salida.banco !== entrada.banco) errores.push("El saldo del banco cambió")
  if (salida.sinReflejar !== entrada.sinReflejar) errores.push("Los abonos sin reflejar no cuadran")
  if (salida.custodia !== entrada.custodia) errores.push("La plata ajena no cuadra")
  if (salida.propia + entrada.custodia !== entrada.banco + entrada.sinReflejar)
    errores.push("La caja propia más la ajena debe ser lo que hay en la cuenta")
  if (salida.faltante !== (salida.propia < 0 ? -salida.propia : 0)) errores.push("El faltante no es lo que falta para cubrir la custodia")
  return errores
}

test("Modelo · en una cuenta con plata ajena, propia más ajena es lo que hay", () => {
  const entrada = { banco: 4_700_000, sinReflejar: 0, custodia: 5_000_000 }
  if (!isDeepStrictEqual(restriccionesCuenta(entrada, { ...entrada, propia: -300_000, faltante: 300_000 }), []))
    throw new Error("El ejemplo acordado fue rechazado")
  if (!isDeepStrictEqual(restriccionesCuenta(entrada, { ...entrada, propia: 200_000, faltante: 0 }), [
    "La caja propia más la ajena debe ser lo que hay en la cuenta",
  ])) throw new Error("Aceptó sumar el cupo de la línea como caja")
})

const caja = async (m: Mundo, accountId = "corriente", userId = "u1") => {
  const c = (await listThirdPartyFunds(m.deps, userId)).accounts.find((a) => a.accountId === accountId)!
  return {
    banco: c.bankBalance, sinReflejar: c.unreflected, custodia: c.reserved, propia: c.ownCash, faltante: c.shortfall,
  }
}

test("Dado un saldo de 4.700.000 con abonos ajenos de 4.000.000 y 1.000.000, cuando miro la cuenta, entonces mi caja es −300.000, faltan 300.000 y la línea sigue en 0", async () => {
  for (const [cupo, usado] of [[0, 0], [2_000_000, 0], [2_000_000, 500_000]]) {
    const cuentas = [cuenta("corriente", 4_700_000)]
    const buckets = [bucket("cash", 0, 0, 4_700_000), bucket("overdraft", cupo, usado, cupo - usado)]
    const m = mundo(cuentas, [movimiento("t4", 4_000_000), movimiento("t1", 1_000_000)], buckets)
    await clasificar(m, "t4")
    await clasificar(m, "t1")
    const salida = await caja(m)
    assert.deepEqual(restriccionesCuenta({ banco: 4_700_000, sinReflejar: 0, custodia: 5_000_000 }, salida), [])
    assert.equal(salida.propia, -300_000)
    assert.equal(salida.faltante, 300_000)
    const [resumen] = (await listThirdPartyFunds(m.deps, "u1")).accounts
    assert.equal(resumen.overdraftUsed, usado, "la línea se informa aparte")

    const hoy = await getCurrentLiquidity(m.deps, "u1")
    assert.deepEqual(
      [hoy.activeCash, hoy.thirdPartyFunds, hoy.ownCash, hoy.overdraftDebt, hoy.netPosition],
      [4_700_000, 5_000_000, -300_000, usado, -300_000 - usado]
    )
    const clp = currencyPositions(cuentas, buckets, await m.deps.thirdPartyFunds.listByUser("u1")).find((p) => p.currency === "CLP")!
    assert.deepEqual(
      [clp.cash, clp.thirdPartyFunds, clp.ownCash, clp.overdraftUsed, clp.overdraftAvailable],
      [4_700_000, 5_000_000, -300_000, usado, cupo - usado]
    )
  }
})

test("Dada plata ajena en la cuenta, cuando devuelvo cualquier parte, entonces bajan el saldo y lo que debo, pero mi caja propia no cambia", async () => {
  for (const devuelto of [1, 333_333, 4_999_999, 5_000_000]) {
    const cuentas = [cuenta("corriente", 5_250_001)]
    const m = mundo(cuentas, [movimiento("recibo", 5_000_000), cargo("devuelvo", devuelto)])
    const { fund } = await clasificar(m, "recibo")
    const antes = await caja(m)
    cuentas[0] = cuenta("corriente", 5_250_001 - devuelto)
    await clasificar(m, "devuelvo", { fundId: fund.id })
    const despues = await caja(m)
    assert.deepEqual(
      restriccionesCuenta({ banco: 5_250_001 - devuelto, sinReflejar: 0, custodia: 5_000_000 - devuelto }, despues),
      []
    )
    assert.equal(despues.propia, antes.propia, `devolver ${devuelto}`)
    assert.equal(despues.propia, 250_001)
  }
})

test("Dado un abono anotado con comprobante, cuando el banco aún no lo refleja, entonces suma a la cuenta sin inflar mi caja, y deja de sumar cuando ese día ya se concilió en Chile", async () => {
  const tabla: [string, Date | null, number][] = [
    ["nunca conciliada", null, 100_000],
    ["conciliada el 27 a las 23:59 de Chile, ya 28 en Londres", new Date("2026-12-28T02:59:59Z"), 100_000],
    ["conciliada el 28 a las 00:00 de Chile", new Date("2026-12-28T03:00:00Z"), 0],
    ["conciliada el 29", new Date("2026-12-29T15:00:00Z"), 0],
  ]
  for (const [caso, reconciledUntil, sinReflejar] of tabla) {
    const m = mundo([cuenta("corriente", 30_000, { reconciledUntil })])
    await registrar(m)
    const salida = await caja(m)
    assert.deepEqual(restriccionesCuenta({ banco: 30_000, sinReflejar, custodia: 100_000 }, salida), [], caso)
    const hoy = await getCurrentLiquidity(m.deps, "u1")
    assert.equal(hoy.ownCash, salida.propia, caso)
    assert.equal(hoy.unreflectedDeposits, sinReflejar, caso)
  }
})

test("Dado un abono ya puesto en un fondo, cuando lo clasifico de nuevo igual, entonces no se duplica; si es a otro fondo, se rechaza", async () => {
  const m = mundo([cuenta("corriente", 100)], [movimiento("t", 100), movimiento("otro", 50)])
  const primero = await clasificar(m, "t")
  assert.deepEqual([primero.created, primero.fund.outstanding, primero.fund.status], [true, 100, "pending"])
  const guardado = m.estado()
  for (const destino of [VIAJE, { party: "  ana  PEREZ ", purpose: "VIAJE" }, { fundId: primero.fund.id }]) {
    const repetido = await clasificar(m, "t", destino)
    assert.deepEqual(repetido, { ...primero, created: false })
  }
  assert.deepEqual(m.estado(), guardado)
  const otroFondo = await clasificar(m, "otro", { party: "Ana Pérez", purpose: "Arriendo" })
  assert.notEqual(otroFondo.fund.id, primero.fund.id, "otro propósito es otro fondo")
  assert.deepEqual(await intentar(m, () => clasificar(m, "t", { fundId: otroFondo.fund.id })), { error: "ThirdPartyFundError", guardado: false })
  assert.deepEqual(await intentar(m, () => clasificar(m, "t", { party: "Ana Pérez", purpose: "Arriendo" })), { error: "ThirdPartyFundError", guardado: false })
})

test("Dado un movimiento que no es plata real de un tercero, cuando intento ponerlo en un fondo, entonces se rechaza y no se guarda nada", async () => {
  const casos: [string, Parameters<typeof movimiento>[2]][] = [
    ["pendiente", { status: "pending" }],
    ["reversado", { status: "reversed" }],
    ["duplicado", { status: "duplicated" }],
    ["traspaso propio", { isInternal: true, internalKind: "own_transfer" }],
    ["interno sin tipo", { isInternal: true }],
    ["anulación de un cargo", { creditKind: "reversal" }],
    ["con reembolso vinculado", { reimbursed: Money.of(40, "CLP") }],
    ["cuota", { installment: true }],
    ["recurrente", { recurring: true }],
  ]
  for (const [caso, over] of casos) {
    const m = mundo([cuenta("corriente", 1_000)], [movimiento("bueno", 500), movimiento("t", 100, over)])
    await clasificar(m, "bueno")
    assert.deepEqual(await intentar(m, () => clasificar(m, "t")), { error: "ThirdPartyFundError", guardado: false }, caso)
  }
})

test("Dada una cuenta que no guarda plata, como tarjeta, línea, inversión o desconectada, cuando pongo ahí un fondo, entonces se rechaza; corriente, ahorro y billetera sirven", async () => {
  const sirve: Partial<Record<AccountType, boolean>> = {
    checking: true, savings: true, wallet: true, credit_card: false, credit_line: false, investment: false,
  }
  const casos: [string, Partial<Account>, boolean][] = [
    ...Object.entries(sirve).map(([tipo, ok]): [string, Partial<Account>, boolean] => [tipo, { accountType: tipo as AccountType }, ok]),
    ["desconectada", { hidden: true }, false],
  ]
  for (const [caso, over, ok] of casos) {
    const m = mundo([cuenta("corriente", 0, over)], [movimiento("t", 70)])
    if (ok) {
      assert.equal((await clasificar(m, "t")).created, true, caso)
      assert.equal((await registrar(m)).created, true, caso)
      continue
    }
    assert.deepEqual(await intentar(m, () => clasificar(m, "t")), { error: "ThirdPartyFundError", guardado: false }, caso)
    assert.deepEqual(await intentar(m, () => registrar(m)), { error: "ThirdPartyFundError", guardado: false }, caso)
  }
})

test("Dado un fondo de 100.000, cuando devuelvo un peso más de lo que queda, entonces se rechaza; justo lo que queda lo cierra", async () => {
  const m = mundo(
    [cuenta("corriente", 0)],
    [movimiento("t", 100_000), cargo("parte", 40_000), cargo("demas", 60_001), cargo("justo", 60_000), cargo("extra", 1)]
  )
  const { fund } = await clasificar(m, "t")
  assert.deepEqual(await intentar(m, () => clasificar(m, "parte")), { error: "ThirdPartyFundError", guardado: false }, "una devolución debe nombrar su fondo")
  assert.deepEqual((await clasificar(m, "parte", { fundId: fund.id })).fund.status, "partial")
  assert.deepEqual(await intentar(m, () => clasificar(m, "demas", { fundId: fund.id })), { error: "ThirdPartyFundError", guardado: false })
  const cerrado = await clasificar(m, "justo", { fundId: fund.id })
  assert.deepEqual([cerrado.fund.outstanding, cerrado.fund.status], [0, "returned"])
  assert.deepEqual(await intentar(m, () => clasificar(m, "extra", { fundId: fund.id })), { error: "ThirdPartyFundError", guardado: false })

  const usd = mundo(
    [cuenta("corriente", 0, { currency: "USD" })],
    [movimiento("t", 10.5, { currency: "USD" }), cargo("demas", 10.51, { currency: "USD" }), cargo("justo", 10.5, { currency: "USD" })]
  )
  const dolares = await clasificar(usd, "t")
  assert.deepEqual(await intentar(usd, () => clasificar(usd, "demas", { fundId: dolares.fund.id })), { error: "ThirdPartyFundError", guardado: false })
  assert.equal((await clasificar(usd, "justo", { fundId: dolares.fund.id })).fund.outstanding, 0)
})

test("Dado un fondo de otra persona o de otra cuenta, cuando intento usarlo, verlo o quitarle algo, entonces se rechaza", async () => {
  const m = mundo(
    [cuenta("corriente"), cuenta("ahorro", 0, { accountType: "savings" }), cuenta("ajena", 0, { userId: "u2" })],
    [
      movimiento("mio", 100), movimiento("en-ahorro", 100, { accountId: "ahorro" }),
      movimiento("ajeno", 100, { userId: "u2", accountId: "ajena" }), movimiento("ajeno-2", 10, { userId: "u2", accountId: "ajena" }),
    ]
  )
  const { fund, entryId } = await clasificar(m, "ajeno", VIAJE, "u2")
  assert.deepEqual(await intentar(m, () => clasificar(m, "ajeno-2")), { error: "NotOwnerError", guardado: false })
  assert.deepEqual(await intentar(m, () => clasificar(m, "mio", { fundId: fund.id })), { error: "ThirdPartyFundNotFoundError", guardado: false })
  assert.deepEqual(await intentar(m, () => registrar(m, { accountId: "ajena" })), { error: "NotOwnerError", guardado: false })
  assert.deepEqual(await intentar(m, () => registrar(m, { fundId: fund.id, party: undefined, purpose: undefined })), { error: "ThirdPartyFundNotFoundError", guardado: false })
  assert.deepEqual(await intentar(m, () => quitar(m, entryId)), { error: "ThirdPartyFundNotFoundError", guardado: false })
  await assert.rejects(getThirdPartyFund(m.deps, "u1", fund.id), ThirdPartyFundNotFoundError)
  await assert.rejects(getMovementThirdParty(m.deps, "u1", "ajeno"), NotOwnerError)
  assert.deepEqual(await listThirdPartyFunds(m.deps, "u1"), { accounts: [] })
  const propio = await clasificar(m, "mio")
  assert.notEqual(propio.fund.id, fund.id, "mismo nombre, otra persona: otro fondo")
  assert.deepEqual(await intentar(m, () => clasificar(m, "en-ahorro", { fundId: propio.fund.id })), { error: "ThirdPartyFundError", guardado: false })
})

test("Dado un fondo en dólares y otro en pesos con el mismo nombre, cuando se mueve uno, entonces el otro y la otra cuenta quedan iguales", async () => {
  const cuentas = [
    cuenta("corriente", 500_000), cuenta("segunda", 80_000),
    cuenta("dolares", 1_000, { currency: "USD" }), cuenta("ahorro", 9_000, { accountType: "savings" }),
  ]
  const m = mundo(cuentas, [
    movimiento("clp", 200_000), movimiento("usd", 750.25, { accountId: "dolares", currency: "USD" }),
    movimiento("aho", 4_000, { accountId: "ahorro" }),
  ])
  await clasificar(m, "clp")
  const antes = await caja(m)
  assert.deepEqual(restriccionesCuenta({ banco: 500_000, sinReflejar: 0, custodia: 200_000 }, antes), [])
  const liquidez = await getCurrentLiquidity(m.deps, "u1")
  await clasificar(m, "usd")
  await clasificar(m, "aho")
  assert.deepEqual(await caja(m), antes)
  assert.equal((await getCurrentLiquidity(m.deps, "u1")).ownCash, liquidez.ownCash, "dólares y ahorro no tocan la caja corriente en pesos")
  assert.equal(liquidez.ownCash, 380_000)
  const [clp, usd] = currencyPositions(cuentas, [], await m.deps.thirdPartyFunds.listByUser("u1"))
  assert.deepEqual([clp.thirdPartyFunds, clp.ownCash, clp.otherBalances, clp.ownOtherBalances], [204_000, 380_000, 9_000, 5_000])
  assert.deepEqual([usd.thirdPartyFunds, usd.ownCash], [750.25, 249.75])
})

test("Dado un abono que falta en la app, cuando lo registro dos veces con la misma referencia, entonces queda uno solo y el saldo del banco no se toca", async () => {
  const m = mundo([cuenta("corriente", 30_000)])
  const primero = await registrar(m)
  assert.deepEqual([primero.created, primero.balanceUpdated, primero.fund.outstanding], [true, false, 100_000])
  const nuevo = m.movimiento(primero.transactionId)
  assert.deepEqual(
    [nuevo.direction, nuevo.amount.toMajor(), nuevo.date, nuevo.origin, nuevo.internalKind],
    ["credit", 100_000, "2026-12-28", "receipt", "third_party"]
  )
  assert.deepEqual(await caja(m), { banco: 30_000, sinReflejar: 100_000, custodia: 100_000, propia: 30_000, faltante: 0 })
  const guardado = m.estado()
  const repetido = await registrar(m, { reference: "  tef-123 " })
  assert.deepEqual(repetido, { ...primero, created: false })
  assert.deepEqual(m.estado(), guardado)
})

test("Dada una referencia ya registrada, cuando la repito con otro monto u otro fondo, entonces se rechaza", async () => {
  const m = mundo([cuenta("corriente")])
  await registrar(m)
  assert.deepEqual(await intentar(m, () => registrar(m, { amount: 100_001 })), { error: "ThirdPartyFundError", guardado: false }, "monto")
  assert.deepEqual(await intentar(m, () => registrar(m, { purpose: "Arriendo" })), { error: "ThirdPartyFundError", guardado: false }, "propósito")
  assert.deepEqual(await intentar(m, () => registrar(m, { party: "Berta" })), { error: "ThirdPartyFundError", guardado: false }, "tercero")
})

test("Dada una referencia ya registrada, cuando la repito con otra fecha, entonces se rechaza", async () => {
  const m = mundo([cuenta("corriente")])
  await registrar(m)
  assert.deepEqual(await intentar(m, () => registrar(m, { date: "2026-12-27" })), { error: "ThirdPartyFundError", guardado: false })
})

test("Dado un abono que falta, cuando el monto no es exacto, la moneda no es la de la cuenta o la fecha es futura, entonces se rechaza", async () => {
  const casos: [string, Partial<RegisterThirdPartyInput>, CurrencyCode][] = [
    ["cero", { amount: 0 }, "CLP"],
    ["negativo", { amount: -1 }, "CLP"],
    ["medio peso", { amount: 1_000.5 }, "CLP"],
    ["menos de medio peso", { amount: 1_000.4 }, "CLP"],
    ["milésimas de dólar", { amount: 10.505, currency: "USD" }, "USD"],
    ["dólares en cuenta en pesos", { amount: 10, currency: "USD" }, "CLP"],
    ["pesos en cuenta en dólares", {}, "USD"],
    ["mañana", { date: "2026-12-31" }, "CLP"],
  ]
  for (const [caso, over, currency] of casos) {
    const m = mundo([cuenta("corriente", 0, { currency })])
    assert.deepEqual(await intentar(m, async () => registrar(m, over)), { error: "ThirdPartyFundError", guardado: false }, caso)
  }
  const m = mundo([cuenta("corriente"), cuenta("dolares", 0, { currency: "USD" })])
  assert.equal((await registrar(m, { date: HOY })).created, true, "hoy sí se puede")
  const usd = await registrar(m, { accountId: "dolares", amount: 10.51, currency: "USD" })
  assert.equal(usd.fund.outstanding, 10.51)
})

test("Dado un abono parecido que ya está en la app, cuando registro el mismo a mano, entonces se rechaza para que clasifique ese", async () => {
  const m = mundo([cuenta("corriente")], [movimiento("ya-esta", 100_000, { date: "2026-12-26" })])
  assert.deepEqual(await intentar(m, () => registrar(m)), { error: "ThirdPartyFundError", guardado: false })
  assert.equal((await clasificar(m, "ya-esta")).fund.outstanding, 100_000)
  assert.deepEqual(await intentar(m, () => registrar(m)), { error: "ThirdPartyFundError", guardado: false }, "también si el parecido ya está en el fondo")
  assert.equal((await registrar(m, { amount: 100_001 })).created, true)
})

test("Dado un abono del que ya devolví parte, cuando lo quito, entonces se rechaza hasta quitar la devolución; lo quitado queda con motivo y fecha", async () => {
  const m = mundo(
    [cuenta("corriente")],
    [movimiento("t", 100, { categoryId: "c-sueldo", incomeSourceId: "sueldo" }), cargo("d", 1, { categoryId: "c-super", reviewed: true })]
  )
  const original = { abono: m.movimiento("t"), cargo: m.movimiento("d") }
  const recibido = await clasificar(m, "t")
  const devuelto = await clasificar(m, "d", { fundId: recibido.fund.id })
  assert.deepEqual(await intentar(m, () => quitar(m, recibido.entryId)), { error: "ThirdPartyFundError", guardado: false })

  const sinDevolucion = await quitar(m, devuelto.entryId, "no era para Ana")
  assert.deepEqual([sinDevolucion.voided, sinDevolucion.fund.outstanding, sinDevolucion.fund.status], [true, 100, "pending"])
  const anulado = await quitar(m, recibido.entryId, "era mío")
  assert.deepEqual([anulado.voided, anulado.fund.outstanding, anulado.fund.status], [true, 0, "voided"])
  assert.deepEqual([m.movimiento("t"), m.movimiento("d")], [original.abono, original.cargo], "vuelven a como estaban")

  const guardado = m.estado()
  assert.equal((await quitar(m, recibido.entryId, "otro motivo")).voided, false)
  assert.deepEqual(m.estado(), guardado, "quitar dos veces no cambia nada")
  const historia = (await getThirdPartyFund(m.deps, "u1", recibido.fund.id)).entries
  assert.deepEqual(historia.map((e) => [e.id, e.voidReason, e.voidedAt]).sort(), [
    [devuelto.entryId, "no era para Ana", "2026-12-20T12:00:00.000Z"],
    [recibido.entryId, "era mío", "2026-12-20T12:00:00.000Z"],
  ].sort())
  assert.equal((await clasificar(m, "t", { party: "Berta", purpose: "Regalo" })).created, true, "libre para otro fondo")
})

test("Dado un abono anotado a mano por error, cuando lo quito, entonces ya no se debe ni cuenta como plata por reflejar, y puedo registrarlo bien", async () => {
  const m = mundo([cuenta("corriente", 30_000)])
  const { entryId } = await registrar(m)
  await quitar(m, entryId)
  assert.deepEqual(await caja(m), { banco: 30_000, sinReflejar: 0, custodia: 0, propia: 30_000, faltante: 0 })
  assert.equal((await registrar(m, { party: "Berta" })).created, true)
})

test("Dado un error al guardar, cuando clasifico o registro un abono, entonces no queda un fondo vacío ni un abono suelto", async () => {
  const m = mundo([cuenta("corriente")], [movimiento("t", 100)])
  m.falla.alAnotar = true
  assert.deepEqual(await intentar(m, () => clasificar(m, "t")), { error: "Error", guardado: false })
  assert.deepEqual(await intentar(m, () => registrar(m)), { error: "Error", guardado: false })
})

const pesos = (n: number) => Money.of(n, "CLP")
const sueldo: IncomeSource = {
  id: "sueldo", userId: "u1", name: "Sueldo", categoryId: "c-sueldo", currency: "CLP", amount: pesos(2_000_000),
  dayOfMonth: 5, startsOn: "2026-01-01", endsOn: null, amounts: [],
}
const delPlan = (id: string, monto: number, over: Partial<Transaction>): Transaction => ({
  id, userId: "u1", accountId: "corriente", categoryId: "c-hogar", date: new Date("2026-12-10T00:00:00Z"), description: id,
  amount: pesos(monto), direction: "debit", status: "confirmed", isInternal: false, externalId: null, creditKind: null, ...over,
})
const categoria = (id: string, type: "income" | "expense") => ({
  id, userId: "u1", name: id, type, icon: null, color: null, description: null, paceEnabled: true,
})
const depsPlan = (txs: Transaction[], mode: PeriodMode) =>
  ({
    accounts: { listByUser: async () => [cuenta("corriente", 1_000_000)] },
    categories: {
      listByUser: async () => [categoria("c-hogar", "expense"), categoria("c-sueldo", "income")],
      listLimitsByUser: async () => [{ id: "l", categoryId: "c-hogar", year: 2026, month: 12, limit: pesos(400_000) }],
    },
    transactions: { listByUserPeriod: async (_: string, range: PeriodRange) => txs.filter((t) => inRange(t.date, range)) },
    monthlyBudgets: { listByUser: async () => [{ id: "b", userId: "u1", year: 2026, month: 12, globalLimit: pesos(500_000) }] },
    incomeSources: { listByUser: async () => [sueldo] },
    budgetPeriod: { get: async () => ({ mode, overrides: {} }) },
    exchangeRates: { clpPerUsdAt: async () => { throw new Error("todo está en pesos") } },
  }) as unknown as Parameters<typeof getBudgetView>[0]

for (const mode of ["calendar", "card_cycle"] as const)
  test(`Dado un mes con sueldo y gastos (${mode === "calendar" ? "mes calendario" : "ciclo de tarjeta"}), cuando recibo y devuelvo plata ajena, entonces no cambian ingreso, gasto, ritmo, topes ni ingreso programado`, async () => {
    const base = [
      delPlan("sueldo-dic", 1_200_000, { direction: "credit", categoryId: "c-sueldo", creditKind: "income", incomeSourceId: "sueldo" }),
      delPlan("super", 90_000, {}),
    ]
    const ajenos = (interno: Partial<Transaction>) => [
      ...base,
      delPlan("recibo", 5_000_000, { direction: "credit", categoryId: "c-sueldo", incomeSourceId: "sueldo", creditKind: "income", ...interno }),
      delPlan("devuelvo", 700_000, { ...interno }),
    ]
    const leer = async (txs: Transaction[]) => {
      const deps = depsPlan(txs, mode)
      return {
        plan: await getBudgetView(deps, "u1", 2026, 12, { frequency: "weekly", today: "2026-12-10" }),
        mes: await getMonthlySummary(deps, "u1", 2026, 12, "2026-12-10"),
      }
    }
    const cifras = async (txs: Transaction[]) => {
      const { plan, mes } = await leer(txs)
      const hogar = plan.categories.find((c) => c.id === "c-hogar")!
      return {
        ingreso: [plan.income, mes.income],
        gasto: [plan.spent, mes.expense],
        programado: [plan.incomeProgress!.received, plan.incomeProgress!.pending],
        hogar: [hogar.limit, hogar.used, hogar.pace!.spent],
        curva: plan.globalPace.daily.reduce((s, x) => s + x, 0),
        excesos: [plan.capsOverspend, plan.monthOverspend],
      }
    }
    const conFondo = ajenos({ isInternal: true, internalKind: "third_party" })
    assert.deepEqual(await cifras(conFondo), {
      ingreso: [2_000_000, 2_000_000],
      gasto: [90_000, 90_000],
      programado: [1_200_000, 800_000],
      hogar: [400_000, 90_000, 90_000],
      curva: 90_000,
      excesos: [0, 0],
    })
    assert.deepEqual(await leer(conFondo), await leer(base))
    const comoPropios = await leer(ajenos({}))
    assert.equal(comoPropios.plan.spent, 790_000, "el cargo cae en el período: si no fuera ajeno, contaría")
    assert.equal(comoPropios.plan.incomeProgress!.received, 6_200_000)
  })

function restriccionesPago(
  entrada: { fondo: number; gasto: number; monto: number },
  salida: { pendiente: number; usado: number; gastoPropio: number }
) {
  const errores: string[] = []
  if (salida.pendiente + salida.usado !== entrada.fondo) errores.push("Lo pendiente más lo usado es lo que entró")
  if (salida.gastoPropio + salida.usado !== entrada.gasto) errores.push("Mi gasto baja justo lo que pagó el tercero")
  if (salida.usado !== entrada.monto) errores.push("Sale del fondo el monto conectado")
  if (salida.pendiente < 0 || salida.gastoPropio < 0) errores.push("Nada queda negativo")
  return errores
}

test("Modelo · pagar un gasto con plata de un tercero", () => {
  const entrada = { fondo: 1_000_000, gasto: 300_000, monto: 200_000 }
  if (!isDeepStrictEqual(restriccionesPago(entrada, { pendiente: 800_000, usado: 200_000, gastoPropio: 100_000 }), []))
    throw new Error("la solución a mano debe cumplir")
  if (!isDeepStrictEqual(restriccionesPago(entrada, { pendiente: 800_000, usado: 200_000, gastoPropio: 300_000 }), ["Mi gasto baja justo lo que pagó el tercero"]))
    throw new Error("contar el gasto entero debe violar la regla")
})

async function pagarConFondo({ fondo, gasto, monto }: { fondo: number; gasto: number; monto: number }) {
  const m = mundo([cuenta("corriente", 0)], [movimiento("abono", fondo), cargo("gasto", gasto, { categoryId: "c-hogar" })])
  const { fund } = await clasificar(m, "abono")
  const pago = { transactionId: "gasto", fundId: fund.id, amount: monto, evidence: "Boleta" }
  const pagado = await spendThirdPartyFund(m.deps, "u1", pago, "app")
  const [neto] = await netBudgetTransactions(
    { reimbursements: { listForTransactions: async () => [{ expenseId: "gasto", creditId: fund.id, amount: pagado.fund.spent, thirdParty: true }] } },
    "u1",
    [{ id: "gasto", userId: "u1", accountId: "corriente", categoryId: "c-hogar", date: new Date(), description: "", externalId: null, amount: Money.of(gasto, "CLP"), direction: "debit", status: "confirmed", isInternal: false }]
  )
  assert.equal(neto.categoryId, "c-hogar")
  assert.equal((await spendThirdPartyFund(m.deps, "u1", pago, "app")).created, false)
  return { pendiente: pagado.fund.outstanding, usado: pagado.fund.spent, gastoPropio: neto.amount.toMajor() }
}

test("Dado un gasto pagado con plata de un tercero, cuando lo conecto entero o en parte, entonces bajan lo que debo y mi gasto en ese monto", async () => {
  for (const [fondo, gasto, monto] of [[1_000_000, 300_000, 200_000], [1_000_000, 300_000, 300_000], [250_001, 300_000, 250_001], [500, 1, 1]]) {
    const entrada = { fondo, gasto, monto }
    const salida = await pagarConFondo(entrada)
    assert.deepEqual(restriccionesPago(entrada, salida), [], JSON.stringify(entrada))
  }
})

test("Dado un fondo y un gasto, cuando intento sacar más que el fondo, el gasto o lo que queda tras un reembolso, entonces se rechaza", async () => {
  const intentos: [string, number, number, number, number][] = [
    ["más que el fondo", 100, 500, 0, 101],
    ["más que el gasto", 500, 100, 0, 101],
    ["lo ya reembolsado", 500, 100, 40, 61],
    ["cero", 500, 100, 0, 0],
    ["con decimales", 500, 100, 0, 10.5],
  ]
  for (const [caso, fondo, gasto, reembolsado, monto] of intentos) {
    const m = mundo([cuenta("corriente", 0)], [movimiento("abono", fondo), cargo("gasto", gasto, { reimbursed: Money.of(reembolsado, "CLP") })])
    const { fund } = await clasificar(m, "abono")
    await assert.rejects(
      spendThirdPartyFund(m.deps, "u1", { transactionId: "gasto", fundId: fund.id, amount: monto, evidence: "Boleta" }, "app"),
      { name: "ThirdPartyFundError" },
      caso
    )
  }
})
