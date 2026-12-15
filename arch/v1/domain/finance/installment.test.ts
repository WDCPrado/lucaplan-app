// Dominio de cuotas: cronograma, reparto, selección de la cuota a registrar, selección del plan
// para un pago de crédito, avance y saldo.
// Corre con: node --test arch/v1/domain/finance/installment.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { Money } from "./money.ts"
import { periodRange } from "../../../shared/billing-cycle.ts"
import {
  accountAllowsKind,
  amountDistance,
  committedForMonth,
  isComplete,
  isInstallmentPayable,
  itemForPayment,
  itemStatus,
  nextDueItem,
  outstanding,
  pickLoanItemFor,
  pickLoanPlanFor,
  progress,
  requiresExactSplit,
  schedule,
  splitAmount,
  splitMatchesTotal,
  toleranceRange,
  type InstallmentItem,
  type InstallmentKind,
  type InstallmentPlan,
} from "./installment.domain.ts"

const clp = (n: number) => Money.fromMinor(n, "CLP")

function pesos(monto: Money) {
  assert.equal(monto.currency, "CLP")
  return Number(monto.minor)
}

// Día civil como llega de un @db.Date: medianoche UTC.
const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d))

function makeItem(
  index: number,
  dueDate: Date,
  amount: Money,
  over: Partial<InstallmentItem> = {}
): InstallmentItem {
  return {
    id: `i${index}`,
    index,
    dueDate,
    amount,
    transactionId: null,
    paidOutsideApp: false,
    ...over,
  }
}

function makePlan(over: Partial<InstallmentPlan> = {}): InstallmentPlan {
  const kind: InstallmentKind = over.kind ?? "loan"
  const count = over.installmentsCount ?? 3
  const total = over.totalAmount ?? clp(300_000)
  const start = over.startDate ?? day(2026, 8, 5)
  const dates = schedule(start, 5, count)
  const amounts = splitAmount(total, count)
  return {
    id: "p1",
    userId: "u1",
    kind,
    accountId: "acc1",
    categoryId: "cat1",
    sourceTransactionId: null,
    description: "Deuda",
    totalAmount: total,
    currency: "CLP",
    installmentsCount: count,
    startDate: start,
    dayOfMonth: 5,
    tolerancePct: 10,
    completedAt: null,
    items: dates.map((d, i) => makeItem(i + 1, d, amounts[i])),
    ...over,
  }
}

// --- Cronograma ---

test("el día 14, con pago el 5, solo el préstamo se premarca pagado si la tarjeta cierra el 22", () => {
  const calendar = {
    overrides: { "2026-12": "2026-12-22" },
    holidays: ["2027-01-29"],
  }
  const today = "2026-12-14"
  const firstMonth = day(2026, 12, 1)
  const card = schedule(firstMonth, 5, 2, 1, { kind: "card", ...calendar })
  const loan = schedule(firstMonth, 5, 2, 1, { kind: "loan", ...calendar })

  assert.equal(isInstallmentPayable(card[0], today), false)
  assert.equal(isInstallmentPayable(loan[0], today), true)
  assert.equal(isInstallmentPayable(card[0], "2026-12-22"), true)
  assert.deepEqual(card, [day(2026, 12, 22), day(2027, 1, 20)])
  assert.deepEqual(loan, [day(2026, 12, 5), day(2027, 1, 5)])
})

test("el cronograma reparte una cuota por mes desde el día de pago", () => {
  const dates = schedule(day(2026, 8, 5), 5, 3)
  assert.deepEqual(
    dates.map((d) => [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]),
    [
      [2026, 8, 5],
      [2026, 9, 5],
      [2026, 10, 5],
    ]
  )
})

test("un día 31 cae al último día en los meses cortos", () => {
  const dates = schedule(day(2026, 1, 31), 31, 3)
  assert.deepEqual(
    dates.map((d) => d.getUTCDate()),
    [31, 28, 31] // enero, febrero (2026 no bisiesto), marzo
  )
})

test("el cronograma cruza el cambio de año", () => {
  const dates = schedule(day(2026, 11, 10), 10, 3)
  assert.deepEqual(
    dates.map((d) => [d.getUTCFullYear(), d.getUTCMonth() + 1]),
    [
      [2026, 11],
      [2026, 12],
      [2027, 1],
    ]
  )
})

// --- Reparto ---

// Todos los importes de las referencias son pesos CLP o centavos USD enteros.
function formulaReparto(total: number, cantidad: number) {
  const anteriores = Array<number>(cantidad - 1).fill(Math.floor(total / cantidad))
  const ultima = anteriores.reduce((pendiente, cuota) => pendiente - cuota, total)
  return [...anteriores, ultima]
}

test("Fórmula · cada cuota se trunca a la unidad mínima y la última salda el resto", () => {
  const exacto = formulaReparto(300_000, 3)
  if (!isDeepStrictEqual(exacto, [100_000, 100_000, 100_000]))
    throw new Error(`300.000 CLP en 3 cuotas de 100.000, dio ${exacto}`)
  const conPeso = formulaReparto(100_000, 3)
  if (!isDeepStrictEqual(conPeso, [33_333, 33_333, 33_334]))
    throw new Error(`100.000 CLP en cuotas de 33.333, 33.333 y 33.334, dio ${conPeso}`)
  const conResto = formulaReparto(1_003, 4)
  if (!isDeepStrictEqual(conResto, [250, 250, 250, 253]))
    throw new Error(`1.003 centavos USD en 4 cuotas de 250, 250, 250 y 253, dio ${conResto}`)
})

test("el reparto por defecto divide el total en partes iguales", () => {
  const esperado = formulaReparto(300_000, 3)
  const cuotas = splitAmount(clp(300_000), 3)
  const real = cuotas.map((cuota) => Number(cuota.minor))
  assert.deepEqual(real, esperado, "300.000 CLP en 3 cuotas")
  assert.ok(cuotas.every((cuota) => cuota.currency === "CLP"))
  assert.equal(cuotas.reduce((suma, cuota) => suma + cuota.minor, BigInt(0)), BigInt(300_000))
})

test("el resto de la división queda en la última cuota y la suma es exacta", () => {
  const repartos = [
    [100_000, "CLP", 3],
    [100_001, "CLP", 3],
    [1_003, "USD", 4],
  ] as const
  for (const [monto, moneda, cantidad] of repartos) {
    const total = Money.fromMinor(monto, moneda)
    const entrada = `${monto} unidades mínimas de ${moneda} en ${cantidad} cuotas`
    const esperado = formulaReparto(monto, cantidad)
    const cuotas = splitAmount(total, cantidad)
    const real = cuotas.map((cuota) => Number(cuota.minor))
    assert.deepEqual(real, esperado, entrada)
    assert.ok(cuotas.every((cuota) => cuota.currency === moneda), entrada)
    assert.equal(cuotas.reduce((suma, cuota) => suma + cuota.minor, BigInt(0)), total.minor, entrada)
    assert.ok(splitMatchesTotal(total, cuotas), entrada)
  }
})

test("solo card exige que los montos sumen el total", () => {
  assert.equal(requiresExactSplit("card"), true)
  assert.equal(requiresExactSplit("loan"), false)
})

function formulaCuadra(total: number, cuotas: number[]) {
  return cuotas.reduce((pendiente, cuota) => pendiente - cuota, total) === 0
}

test("Fórmula · las cuotas editadas deben cubrir el total exacto en CLP", () => {
  if (formulaCuadra(300_000, [120_000, 90_000, 90_000]) !== true)
    throw new Error("120.000 + 90.000 + 90.000 debía cuadrar con 300.000 CLP y no cuadró")
  if (formulaCuadra(300_000, [120_000, 90_000, 89_999]) !== false)
    throw new Error("299.999 CLP cuadraron con 300.000 CLP pese a faltar un peso")
})

test("un monto editado que rompe el total se detecta", () => {
  const ediciones = [
    [120_000, 100_000, 100_000],
    [120_000, 90_000, 90_000],
    [120_000, 90_000, 89_999],
  ]
  for (const cuotas of ediciones) {
    const esperado = formulaCuadra(300_000, cuotas)
    const real = splitMatchesTotal(clp(300_000), cuotas.map(clp))
    assert.equal(real, esperado, `300.000 CLP en cuotas de ${cuotas}`)
  }
})

// --- Cuenta según el tipo ---

test("card exige tarjeta de crédito porque su disparador es el pago de esa tarjeta", () => {
  assert.equal(accountAllowsKind("card", "credit_card"), true)
  assert.equal(accountAllowsKind("card", "checking"), false)
})

test("loan acepta la cuenta de cargo, sea cual sea", () => {
  assert.equal(accountAllowsKind("loan", "checking"), true)
  assert.equal(accountAllowsKind("loan", "credit_card"), true)
})

// --- Selección de la cuota ---

test("se registra la cuota pendiente más antigua ya vencida", () => {
  const plan = makePlan()
  const item = nextDueItem(plan, day(2026, 9, 20))
  assert.equal(item?.index, 1)
})

test("con la primera cuota ya registrada, sigue la segunda", () => {
  const plan = makePlan()
  plan.items[0].transactionId = "t1"
  assert.equal(nextDueItem(plan, day(2026, 9, 20))?.index, 2)
})

test("una cuota que aún no vence no se registra", () => {
  const plan = makePlan()
  assert.equal(nextDueItem(plan, day(2026, 7, 1)), null)
})

test("la cuota que vence justo el día del pago sí se registra", () => {
  const plan = makePlan()
  assert.equal(nextDueItem(plan, day(2026, 8, 5))?.index, 1)
})

test("dos cuotas atrasadas se saldan de a una", () => {
  const plan = makePlan()
  const first = nextDueItem(plan, day(2026, 10, 1))
  assert.equal(first?.index, 1)
  first!.transactionId = "t1"
  assert.equal(nextDueItem(plan, day(2026, 10, 1))?.index, 2)
})

test("una cuota pagada fuera de la app no vuelve a registrarse", () => {
  const plan = makePlan()
  plan.items[0].paidOutsideApp = true
  assert.equal(nextDueItem(plan, day(2026, 9, 20))?.index, 2)
})

// --- Selección del plan para un pago de crédito ---

const payment = (over: Partial<Parameters<typeof pickLoanPlanFor>[0]> = {}) => ({
  accountId: "acc1",
  amount: clp(100_000),
  date: day(2026, 8, 5),
  installmentNumber: null,
  ...over,
})

function formulaDiferencia(pago: number, cuota: number) {
  return Math.abs(pago - cuota)
}

test("Fórmula · la diferencia en CLP es la misma por encima y por debajo de la cuota", () => {
  for (const pago of [94_999, 105_001]) {
    const obtenido = formulaDiferencia(pago, 100_000)
    if (obtenido !== 5_001)
      throw new Error(`Entre ${pago} y 100.000 CLP debía haber 5.001 CLP, dio ${obtenido}`)
  }
})

test("la distancia entre el pago y la cuota cuenta cada peso en ambos sentidos", () => {
  for (const pago of [94_999, 100_000, 105_001]) {
    const esperado = formulaDiferencia(pago, 100_000)
    const real = Number(amountDistance(clp(pago), clp(100_000)))
    assert.equal(real, esperado, `pago de ${pago} CLP, cuota de 100.000 CLP`)
  }
})

function formulaLimite(cuota: number, porcentaje: number, extremo: "min" | "max") {
  // El primer y el último importe entero que caben en la banda porcentual.
  return extremo === "min"
    ? Math.ceil((cuota * (100 - porcentaje)) / 100)
    : Math.floor((cuota * (100 + porcentaje)) / 100)
}

test("Fórmula · la tolerancia nunca admite una fracción de peso de más", () => {
  const inferior = formulaLimite(100_009, 10, "min")
  if (inferior !== 90_009)
    throw new Error(`El 90 % de 100.009 CLP permite desde 90.009 CLP, dio ${inferior}`)
  const superior = formulaLimite(100_009, 10, "max")
  if (superior !== 110_009)
    throw new Error(`El 110 % de 100.009 CLP permite hasta 110.009 CLP, dio ${superior}`)
})

test("los límites de tolerancia incluyen solo pesos enteros dentro del porcentaje", () => {
  for (const porcentaje of [0, 10, 100]) {
    for (const extremo of ["min", "max"] as const) {
      const esperado = formulaLimite(100_009, porcentaje, extremo)
      const real = pesos(toleranceRange(clp(100_009), porcentaje)[extremo])
      assert.equal(real, esperado, `100.009 CLP con ${porcentaje} %, límite ${extremo}`)
    }
  }
})

type CuotaCandidata = { id: string; monto: number; numero: number; tolerancia?: number }

// Solo se comparan montos de cuotas ya identificadas en la misma cuenta, período y moneda.
function formulaCredito(pago: number, numero: number | null, cuotas: CuotaCandidata[]) {
  const admitidas = cuotas.filter(({ monto, tolerancia = 10 }) =>
    formulaDiferencia(pago, monto) * 100 <= monto * tolerancia
  )
  const distancia = (cuota: CuotaCandidata) => formulaDiferencia(pago, cuota.monto)
  // Gana solo si supera a cada alternativa, por cercanía o por número en un empate.
  return admitidas.find((a) => admitidas.every((b) =>
    a === b || distancia(a) < distancia(b) ||
    (distancia(a) === distancia(b) && a.numero === numero && b.numero !== numero)
  ))?.id
}

test("Fórmula · gana la cuota más cercana dentro de tolerancia y el número solo desempata", () => {
  const cuotas = [{ id: "a", monto: 100_000, numero: 2 }, { id: "b", monto: 110_000, numero: 1 }]
  const cercano = formulaCredito(105_001, 2, cuotas)
  if (cercano !== "b")
    throw new Error(`105.001 CLP está a 4.999 de b y a 5.001 de a, ganó ${cercano}`)
  const empate = formulaCredito(105_000, 2, cuotas)
  if (empate !== "a")
    throw new Error(`A 5.000 CLP de ambos, la cuota 2 debía elegir a, ganó ${empate}`)
  const ambiguo = formulaCredito(105_000, null, cuotas)
  if (ambiguo !== undefined)
    throw new Error(`105.000 CLP sin número debía quedar sin asignar, ganó ${ambiguo}`)
  const fuera = formulaCredito(89_999, 2, cuotas)
  if (fuera !== undefined)
    throw new Error(`89.999 CLP está fuera de ambas tolerancias, ganó ${fuera}`)
  const limite = formulaCredito(90_000, null, cuotas)
  if (limite !== "a")
    throw new Error(`90.000 CLP está justo en el límite inferior de a, ganó ${limite}`)
})

test("con un único plan de la cuenta, ese es", () => {
  const plan = makePlan()
  const esperado = formulaCredito(100_000, null, [{ id: "p1", monto: 100_000, numero: 1 }])
  const real = pickLoanPlanFor(payment(), [plan])
  assert.equal(real?.id, esperado)
})

test("un pago de otra cuenta no elige ningún plan", () => {
  const plan = makePlan()
  assert.equal(pickLoanPlanFor(payment({ accountId: "otra" }), [plan]), null)
})

test("un plan completado no reclama pagos", () => {
  const plan = makePlan({ completedAt: day(2026, 7, 1) })
  assert.equal(pickLoanPlanFor(payment(), [plan]), null)
})

test("un plan card no se engancha a un pago de cuota de crédito", () => {
  const plan = makePlan({ kind: "card" })
  assert.equal(pickLoanPlanFor(payment(), [plan]), null)
})

test("la última cuota fuera de tolerancia queda pendiente aunque el plan sea único", () => {
  const plan = makePlan()
  plan.items[0].transactionId = "t1"
  plan.items[1].transactionId = "t2"
  const esperado = formulaCredito(43_120, null, [{ id: "p1", monto: 100_000, numero: 3 }])
  const real = pickLoanPlanFor(
    payment({ amount: clp(43_120), date: day(2026, 10, 5) }),
    [plan]
  )
  assert.equal(real?.id, esperado)
  assert.equal(real, null)
})

test("si el banco nombra la segunda cuota, la tolerancia se calcula sobre esa cuota", () => {
  const plan = makePlan()
  plan.items[1].amount = clp(150_000)
  for (const monto of [100_000, 134_999, 135_000, 165_000, 165_001]) {
    const cargo = payment({ date: day(2026, 9, 5), amount: clp(monto), installmentNumber: 2 })
    const esperado = formulaCredito(monto, 2, [{ id: "p1", monto: 150_000, numero: 2 }])
    const real = pickLoanItemFor(cargo, [plan])
    assert.equal(real?.plan.id, esperado, `cuota 2 de 150.000 CLP, pago de ${monto} CLP`)
    if (esperado === undefined) assert.equal(real, null)
    else assert.equal(real?.item.index, 2)
  }
})

test("un pago fuera del período o con un número inexistente no salda otra cuota", () => {
  const plan = makePlan()
  for (const installmentNumber of [null, 1]) {
    const cargo = (d: number) => payment({ date: day(2026, 9, d), installmentNumber })
    assert.equal(pickLoanItemFor(cargo(5), [plan])?.item.index, 1) // 31 días
    assert.equal(pickLoanItemFor(cargo(6), [plan]), null)
  }
  assert.equal(pickLoanItemFor(payment({ installmentNumber: 4 }), [plan]), null)
})

test("un préstamo de otro período no impide usar el número del aviso en el único vigente", () => {
  const anterior = makePlan({ id: "anterior", startDate: day(2025, 8, 5) })
  const plan = makePlan()
  plan.items[1].amount = clp(150_000)
  const cargo = payment({ date: day(2026, 9, 5), amount: clp(150_000), installmentNumber: 2 })
  const elegido = pickLoanItemFor(cargo, [anterior, plan])
  assert.equal(elegido?.plan.id, plan.id)
  assert.equal(elegido?.item?.index, 2)
})

test("dos planes de la misma cuenta se desempatan por el N° de cuota del correo", () => {
  const a = makePlan({ id: "a" })
  const b = makePlan({ id: "b" })
  b.items[0].transactionId = "t1" // b va una cuota más adelante
  const esperado = formulaCredito(100_000, 2, [
    { id: "a", monto: 100_000, numero: 1 },
    { id: "b", monto: 100_000, numero: 2 },
  ])
  const real = pickLoanPlanFor(
    payment({ date: day(2026, 9, 5), installmentNumber: 2 }),
    [a, b]
  )
  assert.equal(real?.id, esperado)
})

test("sin N° de cuota, dos planes se desempatan por el monto dentro de tolerancia", () => {
  const a = makePlan({ id: "a", totalAmount: clp(300_000) }) // cuotas de 100.000
  const b = makePlan({ id: "b", totalAmount: clp(900_000) }) // cuotas de 300.000
  const esperado = formulaCredito(305_000, null, [
    { id: "a", monto: 100_000, numero: 1 },
    { id: "b", monto: 300_000, numero: 1 },
  ])
  const real = pickLoanPlanFor(payment({ amount: clp(305_000) }), [a, b])
  assert.equal(real?.id, esperado)
})

test("dos planes indistinguibles dejan el gasto suelto", () => {
  const a = makePlan({ id: "a" })
  const b = makePlan({ id: "b" })
  const esperado = formulaCredito(100_000, null, [
    { id: "a", monto: 100_000, numero: 1 },
    { id: "b", monto: 100_000, numero: 1 },
  ])
  const real = pickLoanPlanFor(payment(), [a, b])
  assert.equal(real?.id, esperado)
  assert.equal(real, null)
})

// WDC-120: con varios créditos en la cuenta manda el monto; el N° de cuota solo desempata.

// Plan `loan` con cuotas de `cuota` y las primeras `pagadas` ya saldadas.
function loanPlan(id: string, cuota: number, pagadas: number, start: Date) {
  const plan = makePlan({
    id,
    totalAmount: clp(cuota * 10),
    installmentsCount: 10,
    startDate: start,
  })
  for (let i = 0; i < pagadas; i++) plan.items[i].transactionId = `${id}-t${i + 1}`
  return plan
}

test("Dado el Crédito Consumo ($254.156, va en la cuota 5) y el Viaje Jo ($53.450, va en la 6), cuando llega un cargo de $265.708 con correo «cuota 6», entonces se registra en el Crédito Consumo", () => {
  const credito = loanPlan("credito", 254_156, 4, day(2026, 3, 5)) // cuota 5 vence 5/7
  const viaje = loanPlan("viaje", 53_450, 5, day(2026, 2, 5)) // cuota 6 vence 5/7
  const cuotas = [
    { id: "credito", monto: 254_156, numero: 5 },
    { id: "viaje", monto: 53_450, numero: 6 },
  ]
  for (const numero of [6, 5, null]) {
    const cargo = payment({ amount: clp(265_708), date: day(2026, 7, 5), installmentNumber: numero })
    const esperado = formulaCredito(265_708, numero, cuotas)
    const real = pickLoanPlanFor(cargo, [credito, viaje])
    assert.equal(real?.id, esperado, `265.708 CLP, cuota indicada: ${numero}`)
    assert.equal(pickLoanPlanFor(cargo, [viaje, credito])?.id, esperado, "el orden no importa")
  }
})

test("Dado dos créditos con cuotas de $100.000 y $110.000, cuando llega un cargo que calza con los dos, entonces gana el más cercano y el N° de cuota solo desempata cuando están a igual distancia", () => {
  const a = loanPlan("a", 100_000, 1, day(2026, 8, 5)) // pendiente: cuota 2
  const b = loanPlan("b", 110_000, 0, day(2026, 8, 5)) // pendiente: cuota 1
  const cuotas = [
    { id: "a", monto: 100_000, numero: 2 },
    { id: "b", monto: 110_000, numero: 1 },
  ]
  const pagos = [
    [104_000, null], [104_000, 1], // más cerca de a
    [105_000, 2], [105_000, 1], [105_000, null], // empate
    [105_001, 2], // un peso más, gana b
  ] as const
  for (const [monto, numero] of pagos) {
    const cargo = payment({ amount: clp(monto), date: day(2026, 9, 5), installmentNumber: numero })
    const esperado = formulaCredito(monto, numero, cuotas)
    const real = pickLoanPlanFor(cargo, [a, b])
    assert.equal(real?.id, esperado, `${monto} CLP, cuota indicada: ${numero}`)
    if (esperado === undefined) assert.equal(real, null)
  }
})

test("si el pago queda fuera de ambas tolerancias, ni la cercanía ni el número eligen un crédito", () => {
  const a = loanPlan("a", 100_000, 1, day(2026, 8, 5)) // pendiente: cuota 2
  const b = loanPlan("b", 400_000, 0, day(2026, 8, 5)) // pendiente: cuota 1
  const cuotas = [
    { id: "a", monto: 100_000, numero: 2 },
    { id: "b", monto: 400_000, numero: 1 },
  ]
  for (const [monto, numero] of [[150_000, null], [150_000, 1], [250_000, null]] as const) {
    const cargo = payment({ amount: clp(monto), date: day(2026, 9, 5), installmentNumber: numero })
    const esperado = formulaCredito(monto, numero, cuotas)
    const real = pickLoanPlanFor(cargo, [a, b])
    assert.equal(real?.id, esperado, `${monto} CLP, cuota indicada: ${numero}`)
    assert.equal(real, null)
  }
})

test("con varios créditos se valida la cuota que se adoptaría antes de comparar montos", () => {
  const a = makePlan({ id: "a", tolerancePct: 0 })
  const b = makePlan({ id: "b", totalAmount: clp(330_000) })
  b.items[1].amount = clp(200_000)
  const cargo = payment({ amount: clp(101_000), installmentNumber: 2 })
  const esperado = formulaCredito(101_000, 2, [
    { id: "a", monto: 100_000, numero: 1, tolerancia: 0 },
    { id: "b", monto: 110_000, numero: 1 },
  ])
  const real = pickLoanItemFor(cargo, [a, b])
  assert.equal(real?.plan.id, esperado)
  assert.equal(real?.item.index, 1)
})

test("un pago en otra moneda no elige plan", () => {
  const plan = makePlan()
  const elegido = pickLoanPlanFor(
    payment({ amount: Money.fromMinor(10_000, "USD") }),
    [plan]
  )
  assert.equal(elegido, null)
})

// --- Ítem que salda el pago ---

test("el N° de cuota del correo elige el ítem aunque queden anteriores sin saldar", () => {
  const plan = makePlan()
  const item = itemForPayment(
    plan,
    payment({ date: day(2026, 10, 5), installmentNumber: 3 })
  )
  assert.equal(item?.index, 3)
  assert.equal(plan.items[0].transactionId, null) // la 1 sigue pendiente
})

test("sin N° de cuota se salda la más antigua vencida", () => {
  const plan = makePlan()
  assert.equal(itemForPayment(plan, payment({ date: day(2026, 10, 5) }))?.index, 1)
})

test("si el banco nombra una cuota ya saldada, no se mete en otra", () => {
  // Meterla en la 1 reportaría como cuota 1 lo que el banco llamó cuota 3.
  const plan = makePlan()
  plan.items[2].transactionId = "t3"
  const item = itemForPayment(
    plan,
    payment({ date: day(2026, 10, 5), installmentNumber: 3 })
  )
  assert.equal(item, null)
})

// WDC-178: cuándo el correo reemplaza una cuota generada a mano («Generar cuota»).

// Crédito de 4 cuotas de $100.000 (vencen 5/8, 5/9, 5/10, 5/11): 1 y 2 del banco, 3 generada a
// mano, 4 pendiente.
function withGenerated3(over: Partial<InstallmentPlan> = {}) {
  const plan = makePlan({ installmentsCount: 4, totalAmount: clp(400_000), ...over })
  plan.items[0].transactionId = "banco-1"
  plan.items[1].transactionId = "banco-2"
  plan.items[2].transactionId = "gen-3"
  plan.items[2].manualTransaction = true
  return plan
}

test("Dado la cuota 3 generada a mano y la 4 pendiente, cuando llega sin N° un pago adelantado de la 4 (2 días antes de su vencimiento), entonces no reemplaza la 3", () => {
  const plan = withGenerated3()
  assert.equal(itemForPayment(plan, payment({ date: day(2026, 11, 3) })), null)
})

test("Dado la cuota 3 generada a mano, cuando llega sin N° un pago a 3 días de su vencimiento, entonces la reemplaza", () => {
  const plan = withGenerated3()
  assert.equal(itemForPayment(plan, payment({ date: day(2026, 10, 8) }))?.index, 3)
})

test("Dado la cuota 3 generada a mano, cuando llega sin N° un pago a más de 10 días de cualquier vencimiento, entonces no reemplaza nada", () => {
  const plan = withGenerated3()
  assert.equal(itemForPayment(plan, payment({ date: day(2026, 10, 20) })), null)
})

test("Dado la cuota 2 generada a mano y la 3 pendiente, cuando llega sin N° un pago cerca del vencimiento de la 3, entonces salda la 3 como siempre", () => {
  const plan = makePlan()
  plan.items[0].transactionId = "banco-1"
  plan.items[1].transactionId = "gen-2"
  plan.items[1].manualTransaction = true
  assert.equal(itemForPayment(plan, payment({ date: day(2026, 10, 6) }))?.index, 3)
})

// Crédito cerrado: todas saldadas, la última (vence 5/11) generada a mano.
function closedWithGeneratedLast() {
  const plan = withGenerated3({ id: "cerrado", completedAt: day(2026, 11, 5) })
  plan.items[2].manualTransaction = false
  plan.items[2].transactionId = "banco-3"
  plan.items[3].transactionId = "gen-4"
  plan.items[3].manualTransaction = true
  return plan
}

function formulaReemplazo(pago: number, numero: number | null, generada: CuotaCandidata) {
  if (numero === null) return formulaCredito(pago, null, [generada])
  return numero === generada.numero ? generada.id : undefined
}

test("Fórmula · en un préstamo cerrado solo el número de la cuota generada permite superar la tolerancia", () => {
  const generada = { id: "cerrado", monto: 100_000, numero: 4 }
  const identificada = formulaReemplazo(140_000, 4, generada)
  if (identificada !== "cerrado")
    throw new Error(`La cuota 4 por 140.000 CLP debía reemplazar la de cerrado, dio ${identificada}`)
  const sinNumero = formulaReemplazo(140_000, null, generada)
  if (sinNumero !== undefined)
    throw new Error(`140.000 CLP sin número supera el máximo de 110.000 CLP, ganó ${sinNumero}`)
})

test("Dado un crédito cerrado con su última cuota generada a mano, cuando llega sin N° el primer correo de otro crédito con otro monto, entonces no lo toma", () => {
  const plan = closedWithGeneratedLast()
  const esperado = formulaReemplazo(254_000, null, { id: "cerrado", monto: 100_000, numero: 4 })
  const real = pickLoanPlanFor(payment({ amount: clp(254_000), date: day(2026, 11, 6) }), [plan])
  assert.equal(real?.id, esperado)
  assert.equal(real, null)
})

test("Dado un crédito cerrado con su última cuota generada a mano, cuando llega sin N° un pago de ese monto cerca del vencimiento, entonces lo toma", () => {
  const plan = closedWithGeneratedLast()
  const esperado = formulaReemplazo(103_000, null, { id: "cerrado", monto: 100_000, numero: 4 })
  const real = pickLoanPlanFor(payment({ amount: clp(103_000), date: day(2026, 11, 6) }), [plan])
  assert.equal(real?.id, esperado)
})

test("Dado un crédito cerrado con su última cuota generada a mano, cuando llega un pago un año después, con o sin N°, entonces no lo toma", () => {
  const plan = closedWithGeneratedLast()
  const late = day(2027, 11, 5)
  assert.equal(pickLoanPlanFor(payment({ date: late }), [plan]), null)
  assert.equal(pickLoanPlanFor(payment({ date: late, installmentNumber: 4 }), [plan]), null)
})

test("Dado un crédito cerrado con su última cuota generada a mano, cuando llega el correo «cuota 4» dentro del período, entonces lo toma aunque el monto difiera", () => {
  const plan = closedWithGeneratedLast()
  const esperado = formulaReemplazo(140_000, 4, { id: "cerrado", monto: 100_000, numero: 4 })
  const real = pickLoanPlanFor(
    payment({ amount: clp(140_000), date: day(2026, 11, 20), installmentNumber: 4 }),
    [plan]
  )
  assert.equal(real?.id, esperado)
})

// --- Estado, avance y saldo ---

test("el estado de una cuota distingue registrada, fuera de la app, vencida y por venir", () => {
  const plan = makePlan()
  const hoy = day(2026, 9, 20)
  assert.equal(
    itemStatus(makeItem(1, day(2026, 8, 5), clp(1), { transactionId: "t" }), hoy),
    "paid"
  )
  assert.equal(
    itemStatus(makeItem(1, day(2026, 8, 5), clp(1), { paidOutsideApp: true }), hoy),
    "outside_app"
  )
  assert.equal(itemStatus(plan.items[0], hoy), "overdue")
  assert.equal(itemStatus(plan.items[2], hoy), "upcoming")
})

test("el avance cuenta las cuotas saldadas por cualquier vía", () => {
  const plan = makePlan()
  plan.items[0].transactionId = "t1"
  plan.items[1].paidOutsideApp = true
  assert.deepEqual(progress(plan), { settled: 2, total: 3 })
})

function formulaSaldo(total: number, pagos: number[]) {
  return total - pagos.reduce((registrado, pago) => registrado + pago, 0)
}

test("Fórmula · saldo del préstamo en CLP después de los pagos registrados", () => {
  const saldo = formulaSaldo(4_800_000, [620_000, 620_000])
  if (saldo !== 3_560_000)
    throw new Error(`4.800.000 menos 1.240.000 debía dejar 3.560.000 CLP, dio ${saldo}`)
  const cancelado = formulaSaldo(335_000, [111_666, 111_627, 111_707])
  if (cancelado !== 0)
    throw new Error(`Pagos por 335.000 CLP debían cancelar la deuda, quedó ${cancelado}`)
})

test("el saldo pendiente se calcula sobre lo registrado, no sobre el cronograma", () => {
  const plan = makePlan({ totalAmount: clp(4_800_000), installmentsCount: 48 })
  const pagos = [620_000, 620_000]
  const esperado = formulaSaldo(4_800_000, pagos)
  const real = pesos(outstanding(plan, pagos.map(clp)))
  assert.equal(real, esperado, "4.800.000 CLP con dos pagos de 620.000 CLP")
})

test("cada abono reduce el saldo hasta cancelar el préstamo con el último peso", () => {
  const plan = makePlan({ totalAmount: clp(335_000) })
  const abonos = [111_666, 111_627, 111_706, 1]
  for (let cantidad = 0; cantidad <= abonos.length; cantidad++) {
    const pagos = abonos.slice(0, cantidad)
    const esperado = formulaSaldo(335_000, pagos)
    const real = pesos(outstanding(plan, pagos.map(clp)))
    assert.equal(real, esperado, `335.000 CLP con pagos de [${pagos}]`)
  }
})

const mes = (year: number, month: number) =>
  periodRange(year, month, "calendar", {})

function formulaComprometido(cuotasDelMes: { monto: number; saldada: boolean }[]) {
  return cuotasDelMes.reduce((total, cuota) => total + (cuota.saldada ? 0 : cuota.monto), 0)
}

test("Fórmula · el comprometido en CLP suma solo las cuotas del mes que siguen pendientes", () => {
  const obtenido = formulaComprometido([
    { monto: 100_000, saldada: true },
    { monto: 90_000, saldada: false },
    { monto: 110_001, saldada: false },
  ])
  if (obtenido !== 200_001)
    throw new Error(`90.000 + 110.001 pendientes debían comprometer 200.001 CLP, dio ${obtenido}`)
})

test("el comprometido del mes es la cuota que vence ese mes y aún no se paga", () => {
  const plan = makePlan() // cuotas en ago, sep, oct de 2026
  for (const mesDePago of [8, 9]) {
    const esperado = formulaComprometido([{ monto: 100_000, saldada: false }])
    const real = pesos(committedForMonth(plan, mes(2026, mesDePago)))
    assert.equal(real, esperado, `mes ${mesDePago} de 2026, cuota de 100.000 CLP`)
  }
})

test("una cuota ya pagada no aporta al comprometido de su mes", () => {
  const plan = makePlan()
  plan.items[0].transactionId = "t1"
  const esperado = formulaComprometido([{ monto: 100_000, saldada: true }])
  const real = pesos(committedForMonth(plan, mes(2026, 8)))
  assert.equal(real, esperado, "agosto de 2026, cuota de 100.000 CLP ya pagada")
})

test("un mes sin cuotas no compromete nada", () => {
  const plan = makePlan()
  for (const sinCuotas of [7, 11]) {
    const esperado = formulaComprometido([])
    const real = pesos(committedForMonth(plan, mes(2026, sinCuotas)))
    assert.equal(real, esperado, `mes ${sinCuotas} de 2026 sin cuotas`)
  }
})

test("el plan se completa cuando todas sus cuotas están saldadas", () => {
  const plan = makePlan()
  plan.items.forEach((i) => (i.transactionId = "t"))
  assert.equal(isComplete(plan), true)
})

test("un plan con una cuota pendiente no está completo", () => {
  const plan = makePlan()
  plan.items[0].transactionId = "t"
  assert.equal(isComplete(plan), false)
})

test("WDC-179: el cronograma no depende de la TZ del proceso (Chile o UTC)", () => {
  const prev = process.env.TZ
  try {
    for (const tz of ["America/Santiago", "UTC"]) {
      process.env.TZ = tz
      assert.deepEqual(
        schedule(day(2026, 1, 31), 31, 3).map((d) => d.toISOString().slice(0, 10)),
        ["2026-01-31", "2026-02-28", "2026-03-31"],
        tz
      )
      // El 1 a medianoche UTC es el 31 a las 21:00 en Chile: con getters locales caía un mes antes.
      assert.deepEqual(
        schedule(day(2026, 11, 1), 1, 2, 1).map((d) => d.toISOString().slice(0, 10)),
        ["2026-11-01", "2026-12-01"],
        tz
      )
    }
  } finally {
    if (prev === undefined) delete process.env.TZ
    else process.env.TZ = prev
  }
})
