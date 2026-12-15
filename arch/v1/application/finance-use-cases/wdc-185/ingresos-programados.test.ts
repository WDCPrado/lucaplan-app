// WDC-185 · Ingresos programados: la base del plan («siempre está mi sueldo») más los abonos sueltos.
// Un programado es una expectativa: se conserva hasta el cierre, incluso si llegó solo una parte.
// Corre con: node --test arch/v1/application/finance-use-cases/wdc-185/ingresos-programados.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import type { Transaction } from "../../../domain/finance/finance.domain.ts"
import { NotOwnerError } from "../../../domain/finance/finance.domain.ts"
import {
  IncomeSourceNotFoundError,
  InvalidIncomeSourceError,
  occurrencesIn,
  type IncomeSource,
  type IncomeSourceRepository,
} from "../../../domain/finance/income-source.domain.ts"
import type {
  ReconciliationMovement,
  ReconciliationState,
} from "../../../domain/finance/bank-reconciliation.domain.ts"
import type { StatementDocument, BankReconciliationInput } from "../../../../../lib/schemas/bank-reconciliation.ts"
import { incomeOfPeriod, planIncome } from "../budget-formulas.ts"
import {
  createIncomeSource,
  deleteIncomeSource,
  linkCreditToIncomeSource,
  listIncomeSources,
  setIncomeSourceMonthAmount,
  type IncomeSourceDeps,
} from "../income-source-use-cases.ts"
import { proposeReconciliation } from "../propose-reconciliation.ts"
import { planBankReconciliation } from "../bank-reconciliation.ts"
import { getBudgetView, getMonthlySummary, getPreviousMonthDebt } from "../finance-read.ts"

const source = (id: string, over: Partial<IncomeSource> = {}): IncomeSource => {
  const currency = over.currency ?? "CLP"
  return {
    id,
    userId: "u1",
    name: id,
    categoryId: "sueldo",
    currency,
    amount: Money.of(1_500_000, currency),
    dayOfMonth: 5,
    startsOn: "2026-01-01",
    endsOn: null,
    amounts: [],
    ...over,
  }
}

const credit = (id: string, date: string, amount: number, over: Partial<Transaction> = {}): Transaction => ({
  id,
  userId: "u1",
  accountId: "corriente",
  categoryId: "sueldo",
  date: new Date(`${date}T00:00:00Z`),
  description: id,
  amount: Money.of(amount, (over.amount?.currency ?? "CLP") as CurrencyCode),
  direction: "credit",
  status: "confirmed",
  isInternal: false,
  externalId: null,
  origin: "statement",
  creditKind: "income",
  ...over,
})

const major = (m: Money) => m.toMajor()
const nov = { start: "2026-11-01", end: "2026-11-30" }

// Una moneda por cálculo, en pesos CLP o centavos USD enteros. No hay redondeo.
type Fuente = [programado: number, ...abonos: number[]]

function ingreso(fuentes: Fuente[], sueltos = 0, cerrado = false) {
  return fuentes.reduce((total, [programado, ...abonos]) => {
    const recibido = abonos.reduce((suma, abono) => suma + abono, 0)
    return total + (cerrado ? recibido : Math.max(programado, recibido))
  }, sueltos)
}

test("Fórmula · cada fuente aporta el mayor monto hasta el cierre y después solo lo abonado", () => {
  const fuentes: Fuente[] = [[100_000, 20_000], [50_000, 40_000, 20_000]]
  const abierto = ingreso(fuentes, 5_000)
  if (abierto !== 165_000) throw new Error(`100.000 + 60.000 + 5.000 debían dar 165.000 CLP, dio ${abierto}`)
  const cerrado = ingreso(fuentes, 5_000, true)
  if (cerrado !== 85_000) throw new Error(`20.000 + 60.000 + 5.000 debían dar 85.000 CLP, dio ${cerrado}`)
})

// Variables: aporte y pendiente por fuente; totales por moneda. Sin objetivo.
// Enteros CLP o centavos USD. Las cotas y complementariedad caracterizan el aporte
// abierto sin ejecutar el algoritmo max del producto ni llamar funciones de producción.
type ImporteVerificable = Pick<Money, "minor" | "currency">
function restriccionesIngresos(
  entrada: { fuentes: { esperado: number; recibido: number }[]; sueltos: number; moneda: CurrencyCode; hoy: string; fin: string },
  salida: {
    total: ImporteVerificable; received: ImporteVerificable; expected: ImporteVerificable; pending: ImporteVerificable; closed: boolean
    sources: { contribution: ImporteVerificable; pending: ImporteVerificable; expected: ImporteVerificable; received: ImporteVerificable }[]
  }
) {
  const aportes = salida.sources.map(s => Number(s.contribution.minor))
  const pendientes = salida.sources.map(s => Number(s.pending.minor))
  const errores: string[] = []
  if (aportes.length !== entrada.fuentes.length || pendientes.length !== entrada.fuentes.length)
    return ["Cada fuente conserva su aporte y pendiente"]
  entrada.fuentes.forEach((f, i) => {
    const aporte = aportes[i], pendiente = pendientes[i]
    if (entrada.hoy > entrada.fin) {
      if (aporte !== f.recibido) errores.push(`Fuente ${i}: al cierre solo cuenta lo abonado`)
    } else if (aporte < f.esperado || aporte < f.recibido || (aporte - f.esperado) * (aporte - f.recibido) !== 0)
      errores.push(`Fuente ${i}: abierta cubre esperado y recibido sin inventar ingreso`)
    if (pendiente < 0 || pendiente < f.esperado - f.recibido || pendiente * (pendiente - f.esperado + f.recibido) !== 0)
      errores.push(`Fuente ${i}: pendiente cubre solo lo que falta sin ser negativo`)
  })
  if (Number(salida.pending.minor) !== pendientes.reduce((a, b) => a + b, 0))
    errores.push("El pendiente total conserva lo que falta de cada fuente")
  const importes = [salida.total, salida.received, salida.expected, salida.pending,
    ...salida.sources.flatMap(f => [f.contribution, f.pending, f.expected, f.received])]
  if (importes.some(importe => importe.currency !== entrada.moneda)) errores.push("Todos los importes conservan la moneda consultada")
  if (salida.closed !== (entrada.hoy > entrada.fin)) errores.push("El período cierra solo después de su último día")
  if (Number(salida.total.minor) !== aportes.reduce((a, b) => a + b, entrada.sueltos)) errores.push("Los sueltos se suman una sola vez al aporte de las fuentes")
  if (Number(salida.received.minor) !== entrada.fuentes.reduce((a, f) => a + f.recibido, entrada.sueltos)) errores.push("Recibido conserva todos los abonos reales de su moneda")
  if (Number(salida.expected.minor) !== entrada.fuentes.reduce((a, f) => a + f.esperado, 0)) errores.push("Los sueltos no estaban programados")
  return errores
}

test("Modelo · ingresos abiertos y cerrados por fuente", () => {
  const entrada = {
    fuentes: [{ esperado: 100000, recibido: 20000 }, { esperado: 50000, recibido: 60000 }],
    sueltos: 5000, moneda: "CLP" as const, hoy: "2026-11-30", fin: "2026-11-30",
  }
  const manual: Parameters<typeof restriccionesIngresos>[1] = {
    sources: [
      { contribution: { minor: BigInt(100000), currency: "CLP" }, pending: { minor: BigInt(80000), currency: "CLP" },
        expected: { minor: BigInt(100000), currency: "CLP" }, received: { minor: BigInt(20000), currency: "CLP" } },
      { contribution: { minor: BigInt(60000), currency: "CLP" }, pending: { minor: BigInt(0), currency: "CLP" },
        expected: { minor: BigInt(50000), currency: "CLP" }, received: { minor: BigInt(60000), currency: "CLP" } },
    ],
    total: { minor: BigInt(165000), currency: "CLP" }, received: { minor: BigInt(85000), currency: "CLP" },
    expected: { minor: BigInt(150000), currency: "CLP" }, pending: { minor: BigInt(80000), currency: "CLP" }, closed: false,
  }
  if (!isDeepStrictEqual(restriccionesIngresos(entrada, manual), [])) throw new Error("Ingreso abierto manual rechazado")
  const inventado: typeof manual = {
    ...manual,
    sources: [{ ...manual.sources[0], contribution: { minor: BigInt(100001), currency: "CLP" } }, manual.sources[1]],
    total: { minor: BigInt(165001), currency: "CLP" },
  }
  if (!isDeepStrictEqual(restriccionesIngresos(entrada, inventado),
    ["Fuente 0: abierta cubre esperado y recibido sin inventar ingreso"])) throw new Error("Ingreso inventado no detectado")
  const cerrado: typeof manual = {
    ...manual,
    sources: [{ ...manual.sources[0], contribution: { minor: BigInt(20000), currency: "CLP" } }, manual.sources[1]],
    total: { minor: BigInt(85000), currency: "CLP" }, closed: true,
  }
  if (!isDeepStrictEqual(restriccionesIngresos({ ...entrada, hoy: "2026-12-01" }, cerrado), []))
    throw new Error("Cierre manual rechazado")
  if (!isDeepStrictEqual(restriccionesIngresos(entrada, { ...manual, pending: { minor: BigInt(0), currency: "CLP" } }),
    ["El pendiente total conserva lo que falta de cada fuente"])) throw new Error("Pendiente agregado perdido no detectado")
  if (!isDeepStrictEqual(restriccionesIngresos(entrada, { ...manual, pending: { minor: BigInt(80000), currency: "USD" } }),
    ["Todos los importes conservan la moneda consultada"])) throw new Error("Moneda equivocada no detectada")
  if (!isDeepStrictEqual(restriccionesIngresos(entrada, { ...manual, closed: true }),
    ["El período cierra solo después de su último día"])) throw new Error("Cierre anticipado no detectado")
})

test("ingreso del plan: el programado aporta al menos lo esperado en el período abierto y los sueltos suman aparte", () => {
  const sueldo = source("sueldo")
  for (const abonos of [[], [1_400_000]]) {
    const esperado = ingreso([[1_500_000, ...abonos]])
    const txs = abonos.map((monto) => credit("abono", "2026-11-05", monto, { incomeSourceId: "sueldo" }))
    const real = major(incomeOfPeriod(txs, nov, "CLP", [sueldo]))
    assert.equal(real, esperado, `abonos CLP ${JSON.stringify(abonos)}`)
  }
  // Llegó en dos partes: la suma reemplaza al esperado.
  const enPartes = ingreso([[1_500_000, 1_000_000, 600_000]])
  const partes = [
    credit("a", "2026-11-05", 1_000_000, { incomeSourceId: "sueldo" }),
    credit("b", "2026-11-06", 600_000, { incomeSourceId: "sueldo" }),
  ]
  const p = planIncome(partes, nov, "CLP", [sueldo])
  assert.equal(major(p.total), enPartes)
  assert.deepEqual(p.sources[0].credits.map((t) => t.id), ["a", "b"])
  // Un suelto (sin programado) suma encima del esperado.
  const suelto = [credit("venta", "2026-11-12", 80_000)]
  const conSueldo = ingreso([[1_500_000]], 80_000)
  assert.equal(major(incomeOfPeriod(suelto, nov, "CLP", [sueldo])), conSueldo)
  // Sin programados es la regla de WDC-183: solo abonos.
  const soloVenta = ingreso([], 80_000)
  assert.equal(major(incomeOfPeriod(suelto, nov, "CLP")), soloVenta)
})

test("un abono vinculado cuya fecha cae en un período donde su programado no tiene ocurrencia cuenta como suelto, no se pierde", () => {
  // Termina en octubre: en noviembre no hay ocurrencia, pero el abono atrasado llega el 2.
  const terminado = source("bono", { endsOn: "2026-10-31" })
  const tarde = [credit("bono-oct", "2026-11-02", 300_000, { incomeSourceId: "bono" })]
  const esperado = ingreso([], 300_000)
  const real = planIncome(tarde, nov, "CLP", [terminado])
  assert.equal(real.sources.length, 0)
  assert.deepEqual(real.loose.map((t) => t.id), ["bono-oct"])
  assert.equal(major(real.total), esperado)
  // Un vínculo a un programado que ya no existe también es suelto.
  const sinFuente = ingreso([], 10_000)
  const borrado = [credit("x", "2026-11-03", 10_000, { incomeSourceId: "borrado" })]
  assert.equal(major(incomeOfPeriod(borrado, nov, "CLP", [])), sinFuente)
})

test("CLP y USD por separado: un programado en USD no suma al CLP y sus abonos tampoco", () => {
  const usd = source("freelance", { currency: "USD", amount: Money.of(500, "USD") })
  const clp = source("sueldo")
  const txs = [credit("usd-abono", "2026-11-07", 480, { amount: Money.of(480, "USD"), incomeSourceId: "freelance" })]
  const esperado = ingreso([[1_500_000]])
  const real = major(incomeOfPeriod(txs, nov, "CLP", [usd, clp]))
  assert.equal(real, esperado)
  const conPago = ingreso([[50_000, 48_000]])
  const sinPago = ingreso([[50_000]])
  assert.equal(major(incomeOfPeriod(txs, nov, "USD", [usd, clp])), conPago / 100)
  assert.equal(major(incomeOfPeriod([], nov, "USD", [usd, clp])), sinPago / 100)
})

// Fechas de pago conocidas en el escenario, sin reproducir el calendario del producto.
function programadoCLP(
  base: number,
  fechas: string[],
  { startsOn, endsOn, montos = {} }: { startsOn?: string; endsOn?: string; montos?: Record<string, number> } = {}
) {
  return fechas
    .filter((dia) => (!startsOn || dia >= startsOn) && (!endsOn || dia <= endsOn))
    .reduce((total, dia) => total + (montos[dia.slice(0, 7)] ?? base), 0)
}

test("Fórmula · solo se suman los pagos vigentes y el monto de un mes reemplaza al base", () => {
  const obtenido = programadoCLP(165_114, ["2026-12-05", "2027-01-05", "2027-02-05"], {
    endsOn: "2027-01-05", montos: { "2027-01": 53_448 },
  })
  if (obtenido !== 218_562) throw new Error(`165.114 + 53.448 debían dar 218.562 CLP, dio ${obtenido}`)
})

test("ciclo de tarjeta que cruza meses: el día esperado se busca en cada mes calendario del ciclo (cero, una o dos ocurrencias)", () => {
  const ciclo = { start: "2026-10-26", end: "2026-11-25" }
  assert.deepEqual(occurrencesIn(source("s", { dayOfMonth: 30 }), ciclo), ["2026-10-30"])
  assert.deepEqual(occurrencesIn(source("s", { dayOfMonth: 5 }), ciclo), ["2026-11-05"])
  // Del 1 al 31 de un ciclo largo: dos ocurrencias del día 28.
  const largo = { start: "2026-10-28", end: "2026-11-28" }
  assert.deepEqual(occurrencesIn(source("s", { dayOfMonth: 28 }), largo), ["2026-10-28", "2026-11-28"])
  const esperado = programadoCLP(1_500_000, ["2026-10-28", "2026-11-28"])
  const real = major(incomeOfPeriod([], largo, "CLP", [source("s", { dayOfMonth: 28 })]))
  assert.equal(real, esperado)
  // Mes corto: el 31 cae el último día de febrero.
  assert.deepEqual(occurrencesIn(source("s", { dayOfMonth: 31 }), { start: "2027-02-01", end: "2027-02-28" }), ["2027-02-28"])
  // Un ciclo que no contiene el día: sin ocurrencias, no aporta.
  assert.deepEqual(occurrencesIn(source("s", { dayOfMonth: 26 }), { start: "2026-10-27", end: "2026-11-25" }), [])
})

test("startsOn y endsOn: antes de empezar y después de terminar no hay esperado; los bordes cuentan", () => {
  for (const vigencia of [
    { startsOn: "2026-12-01" }, { startsOn: "2026-11-05" },
    { endsOn: "2026-11-05" }, { endsOn: "2026-11-04" },
  ]) {
    const esperado = programadoCLP(1_500_000, ["2026-11-05"], vigencia)
    const real = major(incomeOfPeriod([], nov, "CLP", [source("s", vigencia)]))
    assert.equal(real, esperado, JSON.stringify(vigencia))
  }
})

test("monto por mes: el esperado de una ocurrencia es el de su mes si se fijó, si no el base (Cuota Viaje Jo)", () => {
  const cuota = source("viaje", {
    amount: Money.of(165_114, "CLP"),
    endsOn: "2027-02-28",
    amounts: [{ month: "2027-01", amount: Money.of(53_448, "CLP") }],
  })
  const mes = (y: number, m: number) => ({
    start: `${y}-${String(m).padStart(2, "0")}-01`,
    end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10),
  })
  for (const periodo of [mes(2026, 12), mes(2027, 1), mes(2027, 2), mes(2027, 3)]) {
    const esperado = programadoCLP(165_114, [periodo.start.slice(0, 7) + "-05"], {
      endsOn: "2027-02-28", montos: { "2027-01": 53_448 },
    })
    const real = major(incomeOfPeriod([], periodo, "CLP", [cuota]))
    assert.equal(real, esperado, periodo.start)
  }
})

// --- Casos de uso con repos en memoria ---

function fixture(txs: Transaction[] = [], sources: IncomeSource[] = [], tope = 0) {
  const categories = [
    { id: "sueldo", type: "income" },
    { id: "gasto", type: "expense" },
  ].map((c) => ({ ...c, userId: "u1", name: c.id, icon: null, color: null, description: null, paceEnabled: true }))
  let seq = 0
  const incomeSources: IncomeSourceRepository = {
    async listByUser(u) {
      return sources.filter((s) => s.userId === u)
    },
    async findById(id) {
      return sources.find((s) => s.id === id) ?? null
    },
    async create(input) {
      const s = { ...input, id: `nuevo-${++seq}`, amounts: [] }
      sources.push(s)
      return s
    },
    async update(id, _u, patch) {
      const i = sources.findIndex((s) => s.id === id)
      sources[i] = { ...sources[i], ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) }
      return sources[i]
    },
    async countLinked(id) {
      return txs.filter((t) => t.incomeSourceId === id).length
    },
    async delete(id) {
      sources.splice(sources.findIndex((s) => s.id === id), 1)
    },
    async setMonthAmount(id, _u, month, amount) {
      const s = sources.find((x) => x.id === id)!
      s.amounts = s.amounts.filter((a) => a.month !== month)
      if (amount) s.amounts.push({ month, amount })
    },
    async linkCredit(transactionId, _u, incomeSourceId) {
      const i = txs.findIndex((t) => t.id === transactionId)
      txs[i] = { ...txs[i], incomeSourceId }
    },
  }
  const deps = {
    accounts: { async listByUser() { return [] } },
    categories: {
      async listByUser() { return categories },
      async listLimitsByUser() {
        return tope ? [{ id: "t", categoryId: "gasto", year: 2026, month: 11, limit: Money.of(tope, "CLP") }] : []
      },
    },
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
    },
    monthlyBudgets: { async listByUser() { return [] }, async setFollowingIncome() { return false } },
    exchangeRates: { async clpPerUsdAt() { return 950 } },
    budgetPeriod: { async get() { return { mode: "calendar", overrides: {} } } },
    incomeSources,
  } as unknown as IncomeSourceDeps
  return { deps, txs, sources }
}

const TODAY = { today: "2026-11-15" }

const sueldoProgramado = () => source("sueldo", { amount: Money.of(100_000, "CLP") })
const anticipo = () => credit("anticipo", "2026-11-05", 20_000, { incomeSourceId: "sueldo" })

function pendiente(programado: number, ...abonos: number[]) {
  return Math.max(0, abonos.reduce((saldo, abono) => saldo - abono, programado))
}

test("Fórmula · los abonos reducen lo pendiente de su fuente hasta cero", () => {
  const parcial = pendiente(10_050, 2_025)
  if (parcial !== 8_025) throw new Error(`De USD 100,50 menos 20,25 debían quedar 8.025 centavos, dio ${parcial}`)
  const exceso = pendiente(100_000, 20_000, 90_000)
  if (exceso !== 0) throw new Error(`Al superar 100.000 CLP debían quedar 0 pendientes, dio ${exceso}`)
})

test("WDC-200: al recibir 20.000 de 100.000, el sueldo figura parcial con 80.000 pendientes", async () => {
  const { deps } = fixture([anticipo()], [sueldoProgramado()])
  const esperado = pendiente(100_000, 20_000)
  const real = await listIncomeSources(deps, "u1", {}, TODAY)
  assert.equal(real[0].period.pending, esperado)
  const { expected, received, status } = real[0].period
  assert.deepEqual([expected, received, status], [100_000, 20_000, "partial"])
})

test("WDC-200: hasta el último día se conserva el sueldo esperado, se suma el exceso de otra fuente y se cuenta el abono suelto", () => {
  const sources = [sueldoProgramado(), source("bono", { amount: Money.of(50_000, "CLP") })]
  const txs = [
    anticipo(),
    credit("extra", "2026-11-08", 60_000, { incomeSourceId: "bono" }),
    credit("venta", "2026-11-09", 5_000),
  ]
  const fuentes: Fuente[] = [[100_000, 20_000], [50_000, 60_000]]
  const esperado = ingreso(fuentes, 5_000)
  const alCierre = ingreso(fuentes, 5_000, true)
  const porRecibir = pendiente(100_000, 20_000) + pendiente(50_000, 60_000)
  const real = planIncome(txs, nov, "CLP", sources, nov.end)
  assert.equal(major(real.total), esperado)
  assert.equal(major(real.expected), 100_000 + 50_000, "la venta suelta no estaba programada")
  assert.equal(major(real.received), alCierre)
  assert.equal(major(real.pending), porRecibir)
  assert.equal(major(planIncome(txs, nov, "CLP", sources, "2026-12-01").total), alCierre)
})

for (const [abono, estado] of [
  [30_000, "partial"],
  [80_000, "received"],
  [90_000, "received"],
] as const) {
  test(`WDC-200: tras el anticipo, un segundo abono de ${abono} actualiza el pendiente y el aporte al plan`, async () => {
    const segundo = credit("segundo", "2026-11-10", abono, { incomeSourceId: "sueldo" })
    const { deps, txs, sources } = fixture([anticipo(), segundo], [sueldoProgramado()])
    const esperado = pendiente(100_000, 20_000, abono)
    const total = ingreso([[100_000, 20_000, abono]])
    const real = await listIncomeSources(deps, "u1", {}, TODAY)
    assert.equal(real[0].period.pending, esperado)
    assert.equal(real[0].period.received, 20_000 + abono)
    assert.equal(real[0].period.status, estado)
    assert.equal(major(planIncome(txs, nov, "CLP", sources, TODAY.today).total), total)
  })
}

test("WDC-200: sin depósito el sueldo cuenta completo hasta el cierre y al día siguiente deja de aportar al plan", () => {
  const sources = [sueldoProgramado()]
  for (const [hoy, cerrado] of [[nov.end, false], ["2026-12-01", true]] as const) {
    const esperado = ingreso([[100_000]], 0, cerrado)
    const real = major(planIncome([], nov, "CLP", sources, hoy).total)
    assert.equal(real, esperado, hoy)
  }
})

test("WDC-200: en dólares el abono parcial conserva los centavos pendientes sin alterar el plan en pesos", async () => {
  const usd = source("freelance", { currency: "USD", amount: Money.of(100.50, "USD") })
  const pago = credit("pago", "2026-11-07", 20.25, { amount: Money.of(20.25, "USD"), incomeSourceId: usd.id })
  const { deps, txs, sources } = fixture([pago], [usd, sueldoProgramado()])
  const esperado = ingreso([[100_000]])
  const centavos = ingreso([[10_050, 2_025]])
  const porRecibir = pendiente(10_050, 2_025)
  const real = major(planIncome(txs, nov, "CLP", sources, TODAY.today).total)
  assert.equal(real, esperado)
  const dolares = planIncome(txs, nov, "USD", sources, TODAY.today).total
  assert.equal(dolares.minor, BigInt(centavos))
  assert.equal(major(dolares), centavos / 100)
  const list = await listIncomeSources(deps, "u1", {}, TODAY)
  const period = list.find((s) => s.id === usd.id)!.period
  assert.deepEqual([period.status, period.pending], ["partial", porRecibir / 100])
})

function disponibleCLP(ingreso: number, tope: number, gasto: number) {
  return (tope > 0 ? Math.min(ingreso, tope) : ingreso) - gasto
}

test("Fórmula · el tope limita cuánto del exceso de otra fuente queda para gastar", () => {
  const sinExceso = disponibleCLP(ingreso([[100_000, 60_000], [100_000, 100_000]]), 220_000, 30_000)
  if (sinExceso !== 170_000) throw new Error(`200.000 menos 30.000 debían dejar 170.000 CLP, dio ${sinExceso}`)
  const conExceso = disponibleCLP(ingreso([[100_000, 60_000], [100_000, 140_000]]), 220_000, 30_000)
  if (conExceso !== 190_000) throw new Error(`Con 240.000 CLP y tope de 220.000 debían quedar 190.000, dio ${conExceso}`)
  const sinTope = disponibleCLP(200_000, 0, 300_001)
  if (sinTope !== -100_001) throw new Error(`Sin tope debían quedar -100.001 CLP, dio ${sinTope}`)
})

// Disponible: conserva el balance y respeta la fórmula cerrada ya validada arriba.
// La igualdad de balance conserva todos los gastos, incluidos los sin categoría.
function restriccionesDisponible(entrada: { ingreso: number; tope: number; gasto: number }, salida: { spendable: { amount: number; margin: number } }) {
  const errores: string[] = []
  const { amount, margin } = salida.spendable
  if (margin + entrada.gasto !== entrada.ingreso) errores.push("El margen conserva ingreso menos todo el gasto")
  if (amount !== disponibleCLP(entrada.ingreso, entrada.tope, entrada.gasto))
    errores.push("El disponible alcanza la menor cota de margen y topes, aunque sea negativa")
  return errores
}

test("Modelo · disponible limitado por margen y topes", () => {
  const entrada = { ingreso: 240000, tope: 220000, gasto: 30000 }
  if (!isDeepStrictEqual(restriccionesDisponible(entrada, { spendable: { amount: 190000, margin: 210000 } }), []))
    throw new Error("Disponible manual válido rechazado")
  if (!isDeepStrictEqual(restriccionesDisponible(entrada, { spendable: { amount: 210000, margin: 210000 } }),
    ["El disponible alcanza la menor cota de margen y topes, aunque sea negativa"])) throw new Error("Exceso sobre tope no detectado")
})

test("El exceso de una fuente aumenta el disponible hasta el tope sin cubrir lo pendiente de la otra", async (t) => {
  const abonos = [1, 60_000, 99_999, 100_000, 100_001, 140_000]
  const fuentes = [sueldoProgramado(), source("bono", { amount: Money.of(100_000, "CLP") })]
  let casos = 0
  for (const a of abonos) {
    for (const b of abonos) {
      const total = ingreso([[100_000, a], [100_000, b]])
      const porRecibir = pendiente(100_000, a) + pendiente(100_000, b)
      const sueldo = credit("a", "2026-11-05", a, { incomeSourceId: "sueldo" })
      const bono = credit("b", "2026-11-05", b, { incomeSourceId: "bono" })
      for (const tope of [0, 199_999, 200_000, 200_001, 220_000, 300_000]) {
        for (const gasto of [30_000, 200_000, 300_001]) {
          const esperado = disponibleCLP(total, tope, gasto)
          const compra = credit("compra", "2026-11-06", gasto, { direction: "debit", creditKind: null, categoryId: "gasto" })
          const { deps } = fixture([sueldo, bono, compra], fuentes, tope)
          const real = await getBudgetView(deps, "u1", 2026, 11, TODAY)
          const caso = JSON.stringify({ a, b, tope, gasto })
          assert.equal(real.spendable.amount, esperado, caso)
          assert.deepEqual(restriccionesDisponible({ ingreso: total, tope, gasto }, real), [], caso)
          assert.equal(real.income, total, caso)
          assert.deepEqual(real.incomeProgress, { expected: 200_000, received: a + b, pending: porRecibir }, caso)
          casos++
        }
      }
    }
  }
  assert.equal(casos, 648)
  t.diagnostic(`${casos} combinaciones de abonos, tope y gasto en CLP`)
})

test("eliminar un programado sin abonos vinculados lo borra; con vínculos termina su vigencia hoy y conserva los abonos", async () => {
  const f = fixture(
    [credit("abono", "2026-10-05", 1_500_000, { incomeSourceId: "con" })],
    [source("sin"), source("con")]
  )
  assert.deepEqual(await deleteIncomeSource(f.deps, "u1", "sin", TODAY), { deleted: true })
  assert.equal(f.sources.some((s) => s.id === "sin"), false)
  assert.deepEqual(await deleteIncomeSource(f.deps, "u1", "con", TODAY), { ended: true })
  assert.equal(f.sources.find((s) => s.id === "con")?.endsOn, "2026-11-15")
  assert.equal(f.txs[0].incomeSourceId, "con")
  // Ajeno: no existe para este usuario.
  await assert.rejects(deleteIncomeSource(f.deps, "otro", "con", TODAY), IncomeSourceNotFoundError)
})

test("vincular: el abono de ingreso se ata a un programado de su moneda; otra moneda, un cargo, un reembolso o algo ajeno se rechazan sin escribir", async () => {
  const f = fixture(
    [
      credit("abono", "2026-11-05", 1_450_000),
      credit("usd", "2026-11-05", 400, { amount: Money.of(400, "USD") }),
      credit("reembolso", "2026-11-06", 20_000, { creditKind: "reimbursement" }),
      credit("cargo", "2026-11-07", 9_000, { direction: "debit", creditKind: null }),
      credit("ajeno", "2026-11-08", 5_000, { userId: "otro" }),
    ],
    [source("sueldo"), source("de-otro", { userId: "otro" })]
  )
  // Antes de vincular: esperado 1.500.000 + abono suelto 1.450.000.
  const suelto = ingreso([[1_500_000]], 1_450_000)
  const sinAbonos = pendiente(1_500_000)
  let [dto] = await listIncomeSources(f.deps, "u1", {}, TODAY)
  assert.equal(dto.period.status, "pending")
  assert.equal(dto.period.pending, sinAbonos)
  // El presupuesto usa la misma definición: esperado + suelto.
  const antes = await getBudgetView(f.deps, "u1", 2026, 11, TODAY)
  assert.equal(antes.income, suelto)

  assert.deepEqual(await linkCreditToIncomeSource(f.deps, "u1", "abono", "sueldo", TODAY), { id: "abono", incomeSourceId: "sueldo" })
  const esperado = ingreso([[1_500_000, 1_450_000]])
  const porRecibir = pendiente(1_500_000, 1_450_000)
  ;[dto] = await listIncomeSources(f.deps, "u1", {}, TODAY)
  assert.equal(dto.period.status, "partial")
  assert.equal(dto.period.received, 1_450_000)
  assert.equal(dto.period.pending, porRecibir)
  assert.deepEqual(dto.period.credits.map((c) => c.id), ["abono"])
  // Vinculado, lo recibido cubre parte del esperado y deja de sumar como suelto.
  const real = await getBudgetView(f.deps, "u1", 2026, 11, TODAY)
  assert.equal(real.income, esperado)
  assert.equal(real.categories.find((c) => c.id === "sueldo")?.limit, esperado)

  await assert.rejects(linkCreditToIncomeSource(f.deps, "u1", "usd", "sueldo", TODAY), InvalidIncomeSourceError)
  await assert.rejects(linkCreditToIncomeSource(f.deps, "u1", "reembolso", "sueldo", TODAY), InvalidIncomeSourceError)
  await assert.rejects(linkCreditToIncomeSource(f.deps, "u1", "cargo", "sueldo", TODAY), InvalidIncomeSourceError)
  await assert.rejects(linkCreditToIncomeSource(f.deps, "u1", "ajeno", "sueldo", TODAY), NotOwnerError)
  await assert.rejects(linkCreditToIncomeSource(f.deps, "u1", "abono", "de-otro", TODAY), IncomeSourceNotFoundError)
  assert.equal(f.txs.find((t) => t.id === "usd")?.incomeSourceId, undefined)

  // Desvincular lo devuelve a suelto.
  await linkCreditToIncomeSource(f.deps, "u1", "abono", null, TODAY)
  assert.equal(f.txs.find((t) => t.id === "abono")?.incomeSourceId, null)
})

test("crear valida la categoría de ingreso y el monto de su moneda; el monto de un mes cambia el esperado de ese período", async () => {
  const f = fixture()
  const base = { name: "Cuota", categoryId: "sueldo", currency: "CLP" as const, amount: 165_114, dayOfMonth: 10, startsOn: "2026-11-01", endsOn: null }
  await assert.rejects(createIncomeSource(f.deps, "u1", { ...base, categoryId: "gasto" }, TODAY), InvalidIncomeSourceError)
  await assert.rejects(createIncomeSource(f.deps, "u1", { ...base, amount: 10.5 }, TODAY), InvalidIncomeSourceError)
  const montos = { "2026-12": 53_448 }
  const esperado = programadoCLP(base.amount, ["2026-11-10"], { montos })
  const created = await createIncomeSource(f.deps, "u1", { ...base, amounts: [{ month: "2026-12", amount: 53_448 }] }, TODAY)
  assert.equal(created.period.expected, esperado)
  const diciembre = programadoCLP(base.amount, ["2026-12-10"], { montos })
  const [dic] = await listIncomeSources(f.deps, "u1", { year: 2026, month: 12 }, TODAY)
  assert.equal(dic.period.expected, diciembre)
  assert.deepEqual(dic.amounts, [{ month: "2026-12", amount: 53_448 }])
  const noviembre = programadoCLP(base.amount, ["2026-11-10"], { montos: { ...montos, "2026-11": 100_000 } })
  const updated = await setIncomeSourceMonthAmount(f.deps, "u1", created.id, "2026-11", 100_000, TODAY)
  assert.equal(updated.period.expected, noviembre)
  const reset = await setIncomeSourceMonthAmount(f.deps, "u1", created.id, "2026-11", null, TODAY)
  assert.equal(reset.period.expected, esperado)
  await assert.rejects(setIncomeSourceMonthAmount(f.deps, "otro", created.id, "2026-11", 1, TODAY), IncomeSourceNotFoundError)
})

// --- Conciliación ---

const reconSource = (id: string, over: Partial<NonNullable<ReconciliationState["incomeSources"]>[number]> = {}) => ({
  id,
  name: "Sueldo Acme",
  categoryId: "sueldo",
  currency: "CLP",
  amount: 1_500_000,
  dayOfMonth: 5,
  startsOn: "2026-01-01",
  endsOn: null,
  amounts: [],
  ...over,
})

const checking = (
  incomeSources: NonNullable<ReconciliationState["incomeSources"]>,
  movements: ReconciliationMovement[] = []
): ReconciliationState => ({
  accountType: "checking",
  reconciledUntil: null,
  buckets: [
    { id: "cash", kind: "cash", currency: "CLP", reconciledAt: null },
    { id: "od", kind: "overdraft", currency: "CLP", reconciledAt: null },
  ],
  movements,
  categories: [
    { id: "gasto", type: "expense" },
    { id: "sueldo", type: "income" },
    { id: "otros", type: "income" },
  ],
  incomeSources,
})

const doc = (amount: number, description = "TRANSF DE ACME SPA"): StatementDocument => ({
  snapshotAt: "2026-11-10T18:00:00-03:00",
  source: "Cartola corriente nov 2026",
  buckets: [
    { kind: "cash", currency: "CLP", limit: 0, used: 0, available: 2_000_000 },
    { kind: "overdraft", currency: "CLP", limit: 500_000, used: 0, available: 500_000 },
  ],
  rows: [{ date: "2026-11-07", description, amount, currency: "CLP", direction: "credit", kind: "income" }],
})

// Tabla por clases: cero o varios candidatos requieren decisión humana; uno puede sugerirse.
function restriccionesVinculo(candidatos: string[], propuesta: { reconcileInput: { additions: { incomeSourceId?: string | null }[] } }) {
  const vinculo = propuesta.reconcileInput.additions[0].incomeSourceId
  if (candidatos.length !== 1) return vinculo === undefined ? [] : ["Sin candidato único no se vincula automáticamente"]
  return vinculo === candidatos[0] ? [] : ["Se sugiere el único programado compatible"]
}

test("Modelo · propuesta de vínculo sin ambigüedad", () => {
  if (!isDeepStrictEqual(restriccionesVinculo(["sueldo"], { reconcileInput: { additions: [{ incomeSourceId: "sueldo" }] } }), [])) throw new Error("Candidato único rechazado")
  if (!isDeepStrictEqual(restriccionesVinculo(["a", "b"], { reconcileInput: { additions: [{ incomeSourceId: "a" }] } }), ["Sin candidato único no se vincula automáticamente"]))
    throw new Error("Ambigüedad no detectada")
})

test("propuesta: un alta de ingreso sugiere el ÚNICO programado de su moneda con ocurrencia a ±5 días e importe ±15%; con dos candidatos no vincula", () => {
  const uno = proposeReconciliation(checking([reconSource("sueldo")]), "corriente", doc(1_400_000))
  assert.deepEqual(restriccionesVinculo(["sueldo"], uno), [])
  assert.equal(uno.reconcileInput.additions[0].incomeSourceId, "sueldo")
  // Fuera del ±15%, sin categoría aprendida: no sugiere.
  const lejos = proposeReconciliation(checking([reconSource("sueldo")]), "corriente", doc(900_000))
  assert.equal(lejos.reconcileInput.additions[0].incomeSourceId, undefined)
  // Otra moneda o fuera de la ventana de días: no.
  assert.equal(
    proposeReconciliation(checking([reconSource("s", { currency: "USD" })]), "corriente", doc(1_500_000)).reconcileInput.additions[0].incomeSourceId,
    undefined
  )
  assert.equal(
    proposeReconciliation(checking([reconSource("s", { dayOfMonth: 20 })]), "corriente", doc(1_500_000)).reconcileInput.additions[0].incomeSourceId,
    undefined
  )
  // Ambiguo: dos programados calzan → sin vínculo, lo decide la persona.
  const dos = proposeReconciliation(
    checking([reconSource("a"), reconSource("b", { dayOfMonth: 8, amount: 1_450_000 })]),
    "corriente",
    doc(1_400_000)
  )
  assert.equal(dos.reconcileInput.additions[0].incomeSourceId, undefined)
  // Categoría aprendida + nombre parecido, aunque el importe no calce.
  const learned = (name: string) => ({
    ...checking([reconSource("sueldo", { name })]),
    learnedIncomeCategories: [{ normalizedText: "TRANSF DE ACME SPA", categoryId: "sueldo" }],
  })
  assert.equal(proposeReconciliation(learned("Sueldo Acme"), "corriente", doc(900_000)).reconcileInput.additions[0].incomeSourceId, "sueldo")
  // Misma categoría pero otro nombre: no basta.
  assert.equal(proposeReconciliation(learned("Arriendo depto"), "corriente", doc(900_000)).reconcileInput.additions[0].incomeSourceId, undefined)
})

test("aplicar: un alta o corrección de ingreso vinculada conserva el monto programado; otra moneda se rechaza", () => {
  const now = new Date("2026-11-10T22:00:00Z")
  const state = checking([reconSource("sueldo"), reconSource("usd", { currency: "USD", amount: 500 })])
  const proposal = proposeReconciliation(state, "corriente", doc(1_400_000))
  const plan = planBankReconciliation(state, proposal.reconcileInput, now)
  assert.equal(plan.additions[0].incomeSourceId, "sueldo")
  assert.ok(!("incomeSourceAmounts" in plan))

  const wrong: BankReconciliationInput = {
    ...proposal.reconcileInput,
    additions: [{ ...proposal.reconcileInput.additions[0], incomeSourceId: "usd" }],
  }
  assert.throws(() => planBankReconciliation(state, wrong, now), /USD/)

  // Corrección de un abono de ingreso ya registrado: el vínculo explícito fija el mes.
  const abono: ReconciliationMovement = {
    id: "abono", date: "2026-11-04", description: "TRANSF DE ACME SPA", amount: 1_300_000, currency: "CLP",
    direction: "credit", categoryId: "sueldo", bucketId: "cash", status: "confirmed", isInternal: false,
    bankReceivedAt: null, linked: false, reimbursementAmount: 0, updatedAt: "2026-11-04T00:00:00Z",
    origin: "email", creditKind: "income", incomeSourceId: null,
  }
  const withAbono = checking([reconSource("sueldo")], [abono])
  const corrected = planBankReconciliation(
    withAbono,
    {
      ...proposal.reconcileInput,
      additions: [],
      corrections: [{
        transactionId: "abono", date: "2026-11-04", description: abono.description, amount: 1_350_000,
        currency: "CLP", categoryId: "sueldo", evidence: "fila 1", incomeSourceId: "sueldo",
      }],
    },
    now
  )
  assert.ok(!("incomeSourceAmounts" in corrected))
  assert.equal(corrected.corrections[0].after.incomeSourceId, "sueldo")
})

test("Un anticipo de 20.000 cubre solo esa parte del gasto de 90.000 al cerrar", async () => {
  const expense = credit("compra", "2026-11-06", 90_000, { direction: "debit", creditKind: null, categoryId: null })
  const { deps } = fixture([anticipo(), expense], [sueldoProgramado()])
  const porRecibir = pendiente(100_000, 20_000)
  for (const [today, cerrado] of [[nov.end, false], ["2026-12-01", true]] as const) {
    const esperado = ingreso([[100_000, 20_000]], 0, cerrado)
    const disponible = disponibleCLP(esperado, 0, 90_000)
    const real = await getBudgetView(deps, "u1", 2026, 11, { today })
    const summary = await getMonthlySummary(deps, "u1", 2026, 11, today)
    assert.equal(real.income, esperado, today)
    assert.equal(summary.income, esperado, today)
    assert.equal(real.spendable.margin, disponible, today)
    assert.equal(real.spendable.amount, disponible, today)
    assert.deepEqual(real.incomeProgress, { expected: 100_000, received: 20_000, pending: porRecibir }, today)
  }
  const deuda = Math.max(0, 90_000 - ingreso([[100_000, 20_000]], 0, true))
  assert.equal(await getPreviousMonthDebt(deps, "u1", 2026, 12, "2026-12-01"), deuda)
})

test("Cada fuente conserva sus anticipos, exceso y pendiente al cerrar, con monedas separadas", () => {
  let casos = 0
  for (const moneda of ["CLP", "USD"] as const)
    for (const a of [0, 1, 9999, 10000, 10001, 14003])
      for (const b of [0, 1, 9999, 10000, 10001, 14003])
        for (const hoy of ["2026-11-29", nov.end, "2026-12-01"]) {
          const sources = [source("a", { currency: moneda, amount: Money.fromMinor(10000, moneda) }),
            source("b", { currency: moneda, amount: Money.fromMinor(10000, moneda) })]
          const txs = [credit("a1", nov.start, 0, { amount: Money.fromMinor(a, moneda), incomeSourceId: "a" }),
            credit("b1", nov.end, 0, { amount: Money.fromMinor(b, moneda), incomeSourceId: "b" }),
            credit("suelto", nov.start, 0, { amount: Money.fromMinor(17, moneda) }),
            credit("otra-moneda", nov.start, 500, { amount: Money.of(500, moneda === "CLP" ? "USD" : "CLP") }),
            credit("reembolso", nov.start, 900, { amount: Money.fromMinor(900, moneda), creditKind: "reimbursement" })]
          const real = planIncome(txs, nov, moneda, sources, hoy)
          const entrada = { fuentes: [{ esperado: 10000, recibido: a }, { esperado: 10000, recibido: b }], sueltos: 17, moneda, hoy, fin: nov.end }
          assert.deepEqual(restriccionesIngresos(entrada, real), [], JSON.stringify({ moneda, a, b, hoy }))
          assert.deepEqual(real.loose.map(t => t.id), ["suelto"])
          assert.deepEqual(real.sources.map(s => s.credits.map(t => t.id)), [["a1"], ["b1"]])
          casos++
        }
  assert.equal(casos, 216)
})

test("La sugerencia respeta cada borde de cinco días y quince por ciento, sin resolver ambigüedad", () => {
  for (const [fecha, cerca] of [["2026-11-01", false], ["2026-11-02", true], ["2026-11-07", true], ["2026-11-12", true], ["2026-11-13", false]] as const)
    for (const [monto, compatible] of [[849999, false], [850000, true], [850001, true], [1149999, true], [1150000, true], [1150001, false]] as const)
      for (const cantidad of [0, 1, 2]) {
        const sources = Array.from({ length: cantidad }, (_, i) => reconSource(`s${i}`, { amount: 1000000, dayOfMonth: 7 }))
        const documento = doc(monto)
        documento.snapshotAt = "2026-11-20T18:00:00-03:00"
        documento.rows[0].date = fecha
        const real = proposeReconciliation(checking(sources), "corriente", documento)
        const candidatos = cerca && compatible ? sources.map(s => s.id) : []
        assert.deepEqual(restriccionesVinculo(candidatos, real), [], JSON.stringify({ fecha, monto, cantidad }))
      }
})

test("Un gasto sin categoría consume el margen y los topes incluso cuando deja disponible negativo", async () => {
  for (const tope of [0, 99999, 100000, 100001]) {
    const compra = credit("sin-categoria", "2026-11-06", 100001, {
      direction: "debit", creditKind: null, categoryId: null,
    })
    const { deps } = fixture([compra], [sueldoProgramado()], tope)
    const real = await getBudgetView(deps, "u1", 2026, 11, TODAY)
    assert.deepEqual(restriccionesDisponible({ ingreso: 100000, tope, gasto: 100001 }, real), [])
    assert.equal(real.spendable.margin, -1)
  }
})
