// Dominio de cuotas: cronograma, reparto, selección de la cuota a registrar, selección del plan
// para un pago de crédito, avance y saldo.
// Corre con: node --test arch/v1/domain/finance/installment.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { Money, type CurrencyCode } from "./money.ts"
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
  const dates = over.items ? [] : schedule(start, 5, count)
  const amounts = over.items ? [] : splitAmount(total, count)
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

// Evento: un pago llega; no debe volver a saldar lo registrado ni saltarse una pendiente
// anterior. En pagos con número manda la cuota nombrada (ventana de 31 días).
// Sin número, una generada solo reemplaza si es la más cercana y está a <=10 días;
// si no, se registra la pendiente de menor índice ya vencida.
const civil = (d: Date) => d.toISOString().slice(0, 10)
const distanciaDias = (a: Date, b: Date) =>
  Math.abs(Date.parse(civil(a)) - Date.parse(civil(b))) / 86_400_000
function restriccionesCuota(
  plan: InstallmentPlan,
  fecha: Date,
  numero: number | null,
  modo: "vencida" | "pago",
  salida: InstallmentItem | null
) {
  const pendiente = (i: InstallmentItem) =>
    i.transactionId === null && !i.paidOutsideApp
  const generada = (i: InstallmentItem) =>
    i.transactionId !== null && i.manualTransaction === true
  // Relaciones de prioridad entre pares: no se ordenan ni se elige un resultado de referencia.
  const reemplazable = (i: InstallmentItem) =>
    generada(i) &&
    distanciaDias(i.dueDate, fecha) <= 10 &&
    plan.items.every(
      (j) =>
        distanciaDias(i.dueDate, fecha) < distanciaDias(j.dueDate, fecha) ||
        (distanciaDias(i.dueDate, fecha) === distanciaDias(j.dueDate, fecha) &&
          i.index <= j.index)
    )
  const factible = (i: InstallmentItem) => {
    if (modo === "pago" && numero !== null)
      return (
        i.index === numero &&
        distanciaDias(i.dueDate, fecha) <= 31 &&
        (pendiente(i) || generada(i))
      )
    if (modo === "pago" && plan.items.some(reemplazable)) return reemplazable(i)
    return (
      pendiente(i) &&
      civil(i.dueDate) <= civil(fecha) &&
      plan.items.every(
        (j) =>
          !pendiente(j) || civil(j.dueDate) > civil(fecha) || i.index <= j.index
      )
    )
  }
  if (salida === null)
    return plan.items.some(factible)
      ? ["Hay una cuota que debe recibir el pago"]
      : []
  const cuota = plan.items.find(
    (i) => i.id === salida.id && i.index === salida.index
  )
  if (!cuota) return ["La cuota debe pertenecer al plan"]
  return factible(cuota)
    ? []
    : ["La cuota incumple estado, vencimiento o prioridad del pago"]
}

test("Modelo · vencimiento y prioridad de la cuota a registrar", () => {
  const plan = makePlan({
    items: [
      makeItem(2, day(2026, 9, 5), clp(10)),
      makeItem(1, day(2026, 8, 5), clp(10)),
    ],
  })
  if (
    !isDeepStrictEqual(
      restriccionesCuota(plan, day(2026, 9, 5), null, "vencida", plan.items[1]),
      []
    )
  )
    throw new Error("La cuota 1 vence primero")
  if (
    !isDeepStrictEqual(
      restriccionesCuota(plan, day(2026, 9, 5), null, "vencida", {
        ...plan.items[1],
      }),
      []
    )
  )
    throw new Error("Una copia de la misma cuota conserva su identidad")
  if (
    !isDeepStrictEqual(
      restriccionesCuota(plan, day(2026, 9, 5), null, "vencida", {
        ...plan.items[1],
        index: 9,
      }),
      ["La cuota debe pertenecer al plan"]
    )
  )
    throw new Error("Un ID con otro índice no identifica la cuota")
  if (
    !isDeepStrictEqual(
      restriccionesCuota(plan, day(2026, 9, 5), null, "vencida", plan.items[0]),
      ["La cuota incumple estado, vencimiento o prioridad del pago"]
    )
  )
    throw new Error("La cuota 2 no adelanta a la 1")
  if (
    !isDeepStrictEqual(
      restriccionesCuota(plan, day(2026, 7, 31), null, "vencida", null),
      []
    )
  )
    throw new Error("No hay cuota vencida")
  if (
    !isDeepStrictEqual(
      restriccionesCuota(plan, day(2026, 9, 5), 2, "pago", plan.items[0]),
      []
    )
  )
    throw new Error("El número permite saltar la primera")
  if (
    !isDeepStrictEqual(
      restriccionesCuota(plan, day(2026, 9, 5), 2, "pago", plan.items[1]),
      ["La cuota incumple estado, vencimiento o prioridad del pago"]
    )
  )
    throw new Error("El número 2 no paga la 1")
})

// Cronograma: una fecha civil por índice, mes consecutivo y día de pago o último día.
// El calendario gregoriano se expresa aritméticamente, sin llamar al calendario del producto.
function restriccionesCronograma(
  inicio: Date,
  dia: number,
  cantidad: number,
  indice: number,
  salida: Date[],
  cierres?: string[]
) {
  const faltas: string[] = []
  if (salida.length !== cantidad)
    faltas.push("Debe haber un vencimiento por cuota")
  salida.forEach((fecha, i) => {
    const mesAbsoluto =
      inicio.getUTCFullYear() * 12 + inicio.getUTCMonth() + i + 1 - indice
    const anio = Math.floor(mesAbsoluto / 12)
    const mes = mesAbsoluto % 12
    const bisiesto = anio % 4 === 0 && (anio % 100 !== 0 || anio % 400 === 0)
    const ultimo = [
      31,
      bisiesto ? 29 : 28,
      31,
      30,
      31,
      30,
      31,
      31,
      30,
      31,
      30,
      31,
    ][mes]
    if (fecha.getUTCFullYear() !== anio || fecha.getUTCMonth() !== mes)
      faltas.push("Cada cuota conserva su mes consecutivo")
    if (
      cierres
        ? civil(fecha) !== cierres[i]
        : fecha.getUTCDate() !== Math.min(dia, ultimo)
    )
      faltas.push("El vencimiento respeta el día de pago o cierre")
    if (fecha.toISOString().slice(11) !== "00:00:00.000Z")
      faltas.push("El vencimiento es un día civil UTC")
  })
  return faltas
}

test("Modelo · cronograma mensual civil", () => {
  if (
    !isDeepStrictEqual(
      restriccionesCronograma(day(2026, 1, 31), 31, 3, 1, [
        day(2026, 1, 31),
        day(2026, 2, 28),
        day(2026, 3, 31),
      ]),
      []
    )
  )
    throw new Error("Febrero de 2026 tiene 28 días")
  if (
    !isDeepStrictEqual(
      restriccionesCronograma(day(2026, 1, 31), 31, 3, 1, [
        day(2026, 1, 31),
        day(2026, 2, 27),
        day(2026, 3, 31),
      ]),
      ["El vencimiento respeta el día de pago o cierre"]
    )
  )
    throw new Error("No puede anticipar un día febrero")
  if (
    !isDeepStrictEqual(
      restriccionesCronograma(
        day(2026, 12, 1),
        5,
        2,
        1,
        [day(2026, 12, 22), day(2027, 1, 20)],
        ["2026-12-22", "2027-01-20"]
      ),
      []
    )
  )
    throw new Error("La tarjeta usa sus cierres")
})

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
  assert.deepEqual(
    restriccionesCronograma(firstMonth, 5, 2, 1, card, [
      "2026-12-22",
      "2027-01-20",
    ]),
    []
  )
  assert.deepEqual(restriccionesCronograma(firstMonth, 5, 2, 1, loan), [])

  assert.equal(isInstallmentPayable(card[0], today), false)
  assert.equal(isInstallmentPayable(loan[0], today), true)
  assert.equal(isInstallmentPayable(card[0], "2026-12-22"), true)
  assert.deepEqual(card, [day(2026, 12, 22), day(2027, 1, 20)])
  assert.deepEqual(loan, [day(2026, 12, 5), day(2027, 1, 5)])
})

test("el cronograma reparte una cuota por mes desde el día de pago", () => {
  const dates = schedule(day(2026, 8, 5), 5, 3)
  assert.deepEqual(restriccionesCronograma(day(2026, 8, 5), 5, 3, 1, dates), [])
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
    restriccionesCronograma(day(2026, 1, 31), 31, 3, 1, dates),
    []
  )
  assert.deepEqual(
    dates.map((d) => d.getUTCDate()),
    [31, 28, 31] // enero, febrero (2026 no bisiesto), marzo
  )
})

test("el cronograma cruza el cambio de año", () => {
  const dates = schedule(day(2026, 11, 10), 10, 3)
  assert.deepEqual(
    restriccionesCronograma(day(2026, 11, 10), 10, 3, 1, dates),
    []
  )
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
// Variables: un importe entero por cuota, en la moneda del total. Sin objetivo.
// Las anteriores a la última son iguales y su residuo está en [0, cantidad).
// Esto caracteriza el truncamiento sin construir el reparto esperado.
type Importe = { minor: bigint; currency: CurrencyCode }

function restriccionesReparto(total: Importe, cantidad: number, cuotas: Importe[]) {
  const faltas: string[] = []
  if (cuotas.length !== cantidad)
    faltas.push("Debe haber una cuota por vencimiento")
  if (cuotas.some((c) => c.currency !== total.currency))
    faltas.push("Las cuotas conservan la moneda")
  if (cuotas.reduce((s, c) => s + c.minor, BigInt(0)) !== total.minor)
    faltas.push("Las cuotas suman el total exacto")
  for (const cuota of cuotas.slice(0, -1)) {
    const residuo = total.minor - cuota.minor * BigInt(cantidad)
    if (residuo < BigInt(0) || residuo >= BigInt(cantidad))
      faltas.push("Solo la última cuota absorbe el resto")
  }
  return faltas
}

test("Modelo · reparto en pesos y centavos con resto en la última cuota", () => {
  const pesos = (n: number): Importe => ({ minor: BigInt(n), currency: "CLP" })
  const centavos = (n: number): Importe => ({ minor: BigInt(n), currency: "USD" })
  const exacto = restriccionesReparto(pesos(300_000), 3, [100_000, 100_000, 100_000].map(pesos))
  if (!isDeepStrictEqual(exacto, [])) throw new Error(exacto.join(", "))
  const conPeso = restriccionesReparto(pesos(100_000), 3, [33_333, 33_333, 33_334].map(pesos))
  if (!isDeepStrictEqual(conPeso, [])) throw new Error(conPeso.join(", "))
  const dolares = restriccionesReparto(centavos(1_003), 4, [250, 250, 250, 253].map(centavos))
  if (!isDeepStrictEqual(dolares, [])) throw new Error(dolares.join(", "))
  const invertido = restriccionesReparto(pesos(10), 3, [4, 3, 3].map(pesos))
  if (!isDeepStrictEqual(invertido, ["Solo la última cuota absorbe el resto"]))
    throw new Error(`El resto quedó en la primera cuota y el modelo dio ${JSON.stringify(invertido)}`)
})

test("el reparto por defecto divide el total en partes iguales", () => {
  const cuotas = splitAmount(clp(300_000), 3)
  assert.deepEqual(restriccionesReparto({ minor: BigInt(300_000), currency: "CLP" }, 3, cuotas), [])
  assert.deepEqual(
    cuotas.map((c) => Number(c.minor)),
    [100_000, 100_000, 100_000]
  )
})

test("el resto de la división queda en la última cuota y la suma es exacta", () => {
  for (const [monto, moneda, cantidad] of [
    [100_000, "CLP", 3],
    [100_001, "CLP", 3],
    [1_003, "USD", 4],
  ] as const) {
    const total = Money.fromMinor(monto, moneda)
    const cuotas = splitAmount(total, cantidad)
    assert.deepEqual(
      restriccionesReparto({ minor: BigInt(monto), currency: moneda }, cantidad, cuotas),
      [],
      `${monto} ${moneda} en ${cantidad}`
    )
    assert.ok(splitMatchesTotal(total, cuotas))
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
    throw new Error(
      "120.000 + 90.000 + 90.000 debía cuadrar con 300.000 CLP y no cuadró"
    )
  if (formulaCuadra(300_000, [120_000, 90_000, 89_999]) !== false)
    throw new Error(
      "299.999 CLP cuadraron con 300.000 CLP pese a faltar un peso"
    )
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
  assert.deepEqual(
    restriccionesCuota(plan, day(2026, 9, 20), null, "vencida", item),
    []
  )
  assert.equal(item?.index, 1)
})

test("con la primera cuota ya registrada, sigue la segunda", () => {
  const plan = makePlan()
  plan.items[0].transactionId = "t1"
  const fecha = day(2026, 9, 20)
  const item = nextDueItem(plan, fecha)
  assert.equal(item?.index, 2)
  assert.deepEqual(restriccionesCuota(plan, fecha, null, "vencida", item), [])
})

test("una cuota que aún no vence no se registra", () => {
  const plan = makePlan()
  const fecha = day(2026, 7, 1)
  const item = nextDueItem(plan, fecha)
  assert.equal(item, null)
  assert.deepEqual(restriccionesCuota(plan, fecha, null, "vencida", item), [])
})

test("la cuota que vence justo el día del pago sí se registra", () => {
  const plan = makePlan()
  const fecha = day(2026, 8, 5)
  const item = nextDueItem(plan, fecha)
  assert.equal(item?.index, 1)
  assert.deepEqual(restriccionesCuota(plan, fecha, null, "vencida", item), [])
})

test("dos cuotas atrasadas se saldan de a una", () => {
  const plan = makePlan()
  const first = nextDueItem(plan, day(2026, 10, 1))
  assert.equal(first?.index, 1)
  first!.transactionId = "t1"
  const fecha = day(2026, 10, 1)
  const item = nextDueItem(plan, fecha)
  assert.equal(item?.index, 2)
  assert.deepEqual(restriccionesCuota(plan, fecha, null, "vencida", item), [])
})

test("una cuota pagada fuera de la app no vuelve a registrarse", () => {
  const plan = makePlan()
  plan.items[0].paidOutsideApp = true
  const fecha = day(2026, 9, 20)
  const item = nextDueItem(plan, fecha)
  assert.equal(item?.index, 2)
  assert.deepEqual(restriccionesCuota(plan, fecha, null, "vencida", item), [])
})

// --- Selección del plan para un pago de crédito ---

const payment = (
  over: Partial<Parameters<typeof pickLoanPlanFor>[0]> = {}
) => ({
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
      throw new Error(
        `Entre ${pago} y 100.000 CLP debía haber 5.001 CLP, dio ${obtenido}`
      )
  }
})

test("la distancia entre el pago y la cuota cuenta cada peso en ambos sentidos", () => {
  for (const pago of [94_999, 100_000, 105_001]) {
    const esperado = formulaDiferencia(pago, 100_000)
    const real = Number(amountDistance(clp(pago), clp(100_000)))
    assert.equal(real, esperado, `pago de ${pago} CLP, cuota de 100.000 CLP`)
  }
})

function formulaLimite(
  cuota: number,
  porcentaje: number,
  extremo: "min" | "max"
) {
  // El primer y el último importe entero que caben en la banda porcentual.
  return extremo === "min"
    ? Math.ceil((cuota * (100 - porcentaje)) / 100)
    : Math.floor((cuota * (100 + porcentaje)) / 100)
}

test("Fórmula · la tolerancia nunca admite una fracción de peso de más", () => {
  const inferior = formulaLimite(100_009, 10, "min")
  if (inferior !== 90_009)
    throw new Error(
      `El 90 % de 100.009 CLP permite desde 90.009 CLP, dio ${inferior}`
    )
  const superior = formulaLimite(100_009, 10, "max")
  if (superior !== 110_009)
    throw new Error(
      `El 110 % de 100.009 CLP permite hasta 110.009 CLP, dio ${superior}`
    )
})

test("los límites de tolerancia incluyen solo pesos enteros dentro del porcentaje", () => {
  for (const porcentaje of [0, 10, 100]) {
    for (const extremo of ["min", "max"] as const) {
      const esperado = formulaLimite(100_009, porcentaje, extremo)
      const real = pesos(toleranceRange(clp(100_009), porcentaje)[extremo])
      assert.equal(
        real,
        esperado,
        `100.009 CLP con ${porcentaje} %, límite ${extremo}`
      )
    }
  }
})

type CuotaCandidata = {
  id: string
  monto: number
  numero: number
  tolerancia?: number
}

// Solo se comparan montos de cuotas ya identificadas en la misma cuenta, período y moneda.
// Asignación: salida = ID de un crédito o null si no hay ganador único.
// Restricción dura: banda porcentual. Objetivo: mínima distancia monetaria;
// entre óptimos, el número informado solo sirve si identifica exactamente uno.
// Las cuotas de esta referencia ya pertenecen a la cuenta, moneda y período del pago.
type SeleccionCredito = string | InstallmentPlan | { plan: InstallmentPlan; item: InstallmentItem } | null

function identidadCredito(salida: SeleccionCredito) {
  if (salida === null || typeof salida === "string") return salida
  return "plan" in salida ? salida.plan.id : salida.id
}

function restriccionesCredito(
  pago: number,
  numero: number | null,
  cuotas: CuotaCandidata[],
  resultado: SeleccionCredito
) {
  const salida = identidadCredito(resultado)
  const admisible = (c: CuotaCandidata) =>
    Math.abs(pago - c.monto) * 100 <= c.monto * (c.tolerancia ?? 10)
  const domina = (a: CuotaCandidata, b: CuotaCandidata) =>
    Math.abs(pago - a.monto) < Math.abs(pago - b.monto) ||
    (Math.abs(pago - a.monto) === Math.abs(pago - b.monto) &&
      a.numero === numero &&
      b.numero !== numero)
  const ganadores = cuotas.filter(
    (a) =>
      admisible(a) &&
      cuotas.every((b) => a.id === b.id || !admisible(b) || domina(a, b))
  )
  if (salida === null)
    return ganadores.length ? ["El ganador único debe recibir el pago"] : []
  const elegida = cuotas.find((c) => c.id === salida)
  if (!elegida || !admisible(elegida))
    return ["La cuota elegida debe estar dentro de tolerancia"]
  if (!ganadores.some((c) => c.id === elegida.id))
    return ["La cercanía manda y el número solo desempata un óptimo único"]
  return []
}

test("Modelo · cercanía, tolerancia y número de cuota", () => {
  const cuotas = [
    { id: "a", monto: 100_000, numero: 2 },
    { id: "b", monto: 110_000, numero: 1 },
  ]
  if (!isDeepStrictEqual(restriccionesCredito(105_001, 2, cuotas, "b"), []))
    throw new Error("b está a 4.999 pesos")
  if (!isDeepStrictEqual(restriccionesCredito(105_000, 2, cuotas, "a"), []))
    throw new Error("El número 2 desempata")
  if (
    !isDeepStrictEqual(
      restriccionesCredito(105_000, null, cuotas, null),
      []
    )
  )
    throw new Error("Sin número hay ambigüedad")
  if (
    !isDeepStrictEqual(restriccionesCredito(89_999, 2, cuotas, null), [])
  )
    throw new Error("Pago fuera de banda")
  if (!isDeepStrictEqual(restriccionesCredito(90_000, null, cuotas, "a"), []))
    throw new Error("El límite es inclusivo")
  if (
    !isDeepStrictEqual(restriccionesCredito(105_001, 2, cuotas, "a"), [
      "La cercanía manda y el número solo desempata un óptimo único",
    ])
  )
    throw new Error("El número no debe vencer a la cercanía")
  if (
    !isDeepStrictEqual(restriccionesCredito(89_999, 2, cuotas, "a"), [
      "La cuota elegida debe estar dentro de tolerancia",
    ])
  )
    throw new Error("Un peso bajo el límite se rechaza")
  if (
    !isDeepStrictEqual(restriccionesCredito(90_000, null, cuotas, null), [
      "El ganador único debe recibir el pago",
    ])
  )
    throw new Error("No se puede omitir un ganador")
})

test("con un único plan de la cuenta, ese es", () => {
  const plan = makePlan()
  const real = pickLoanPlanFor(payment(), [plan])
  assert.deepEqual(
    restriccionesCredito(
      100_000,
      null,
      [{ id: "p1", monto: 100_000, numero: 1 }],
      real
    ),
    []
  )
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
  const real = pickLoanPlanFor(
    payment({ amount: clp(43_120), date: day(2026, 10, 5) }),
    [plan]
  )
  assert.deepEqual(
    restriccionesCredito(
      43_120,
      null,
      [{ id: "p1", monto: 100_000, numero: 3 }],
      real
    ),
    []
  )
  assert.equal(real, null)
})

test("si el banco nombra la segunda cuota, la tolerancia se calcula sobre esa cuota", () => {
  const plan = makePlan()
  plan.items[1].amount = clp(150_000)
  for (const monto of [100_000, 134_999, 135_000, 165_000, 165_001]) {
    const cargo = payment({
      date: day(2026, 9, 5),
      amount: clp(monto),
      installmentNumber: 2,
    })
    const real = pickLoanItemFor(cargo, [plan])
    assert.deepEqual(
      restriccionesCredito(
        monto,
        2,
        [{ id: "p1", monto: 150_000, numero: 2 }],
        real
      ),
      []
    )
    if (monto === 135_000 || monto === 165_000) assert.equal(real?.item.index, 2)
    else assert.equal(real, null)
  }
})

test("un pago fuera del período o con un número inexistente no salda otra cuota", () => {
  const plan = makePlan()
  for (const installmentNumber of [null, 1]) {
    const cargo = (d: number) =>
      payment({ date: day(2026, 9, d), installmentNumber })
    assert.equal(pickLoanItemFor(cargo(5), [plan])?.item.index, 1) // 31 días
    assert.equal(pickLoanItemFor(cargo(6), [plan]), null)
  }
  assert.equal(pickLoanItemFor(payment({ installmentNumber: 4 }), [plan]), null)
})

test("un préstamo de otro período no impide usar el número del aviso en el único vigente", () => {
  const anterior = makePlan({ id: "anterior", startDate: day(2025, 8, 5) })
  const plan = makePlan()
  plan.items[1].amount = clp(150_000)
  const cargo = payment({
    date: day(2026, 9, 5),
    amount: clp(150_000),
    installmentNumber: 2,
  })
  const elegido = pickLoanItemFor(cargo, [anterior, plan])
  assert.deepEqual(
    restriccionesCredito(
      150_000,
      2,
      [{ id: "p1", monto: 150_000, numero: 2 }],
      elegido
    ),
    []
  )
  assert.equal(elegido?.plan.id, "p1")
  assert.equal(elegido?.item?.index, 2)
})

test("dos planes de la misma cuenta se desempatan por el N° de cuota del correo", () => {
  const a = makePlan({ id: "a" })
  const b = makePlan({ id: "b" })
  b.items[0].transactionId = "t1" // b va una cuota más adelante
  const real = pickLoanPlanFor(
    payment({ date: day(2026, 9, 5), installmentNumber: 2 }),
    [a, b]
  )
  assert.deepEqual(
    restriccionesCredito(
      100_000,
      2,
      [
        { id: "a", monto: 100_000, numero: 1 },
        { id: "b", monto: 100_000, numero: 2 },
      ],
      real
    ),
    []
  )
})

test("sin N° de cuota, dos planes se desempatan por el monto dentro de tolerancia", () => {
  const a = makePlan({ id: "a", totalAmount: clp(300_000) }) // cuotas de 100.000
  const b = makePlan({ id: "b", totalAmount: clp(900_000) }) // cuotas de 300.000
  const real = pickLoanPlanFor(payment({ amount: clp(305_000) }), [a, b])
  assert.deepEqual(
    restriccionesCredito(
      305_000,
      null,
      [
        { id: "a", monto: 100_000, numero: 1 },
        { id: "b", monto: 300_000, numero: 1 },
      ],
      real
    ),
    []
  )
})

test("dos planes indistinguibles dejan el gasto suelto", () => {
  const a = makePlan({ id: "a" })
  const b = makePlan({ id: "b" })
  const real = pickLoanPlanFor(payment(), [a, b])
  assert.deepEqual(
    restriccionesCredito(
      100_000,
      null,
      [
        { id: "a", monto: 100_000, numero: 1 },
        { id: "b", monto: 100_000, numero: 1 },
      ],
      real
    ),
    []
  )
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
  for (let i = 0; i < pagadas; i++)
    plan.items[i].transactionId = `${id}-t${i + 1}`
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
    const cargo = payment({
      amount: clp(265_708),
      date: day(2026, 7, 5),
      installmentNumber: numero,
    })
    const real = pickLoanPlanFor(cargo, [credito, viaje])
    assert.deepEqual(restriccionesCredito(265_708, numero, cuotas, real), [])
    assert.deepEqual(
      restriccionesCredito(
        265_708,
        numero,
        cuotas,
        pickLoanPlanFor(cargo, [viaje, credito])
      ),
      [],
      "el orden no importa"
    )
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
    [104_000, null],
    [104_000, 1], // más cerca de a
    [105_000, 2],
    [105_000, 1],
    [105_000, null], // empate
    [105_001, 2], // un peso más, gana b
  ] as const
  for (const [monto, numero] of pagos) {
    const cargo = payment({
      amount: clp(monto),
      date: day(2026, 9, 5),
      installmentNumber: numero,
    })
    const real = pickLoanPlanFor(cargo, [a, b])
    assert.deepEqual(restriccionesCredito(monto, numero, cuotas, real), [])
    if (monto === 105_000 && numero === null) assert.equal(real, null)
  }
})

test("si el pago queda fuera de ambas tolerancias, ni la cercanía ni el número eligen un crédito", () => {
  const a = loanPlan("a", 100_000, 1, day(2026, 8, 5)) // pendiente: cuota 2
  const b = loanPlan("b", 400_000, 0, day(2026, 8, 5)) // pendiente: cuota 1
  const cuotas = [
    { id: "a", monto: 100_000, numero: 2 },
    { id: "b", monto: 400_000, numero: 1 },
  ]
  for (const [monto, numero] of [
    [150_000, null],
    [150_000, 1],
    [250_000, null],
  ] as const) {
    const cargo = payment({
      amount: clp(monto),
      date: day(2026, 9, 5),
      installmentNumber: numero,
    })
    const real = pickLoanPlanFor(cargo, [a, b])
    assert.deepEqual(restriccionesCredito(monto, numero, cuotas, real), [])
    assert.equal(real, null)
  }
})

test("con varios créditos se valida la cuota que se adoptaría antes de comparar montos", () => {
  const a = makePlan({ id: "a", tolerancePct: 0 })
  const b = makePlan({ id: "b", totalAmount: clp(330_000) })
  b.items[1].amount = clp(200_000)
  const cargo = payment({ amount: clp(101_000), installmentNumber: 2 })
  const real = pickLoanItemFor(cargo, [a, b])
  assert.deepEqual(
    restriccionesCredito(
      101_000,
      2,
      [
        { id: "a", monto: 100_000, numero: 1, tolerancia: 0 },
        { id: "b", monto: 110_000, numero: 1 },
      ],
      real
    ),
    []
  )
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
  const cargo = payment({ date: day(2026, 10, 5), installmentNumber: 3 })
  const item = itemForPayment(plan, cargo)
  assert.equal(item?.index, 3)
  assert.equal(plan.items[0].transactionId, null) // la 1 sigue pendiente
  assert.deepEqual(restriccionesCuota(plan, cargo.date, cargo.installmentNumber, "pago", item), [])
})

test("sin N° de cuota se salda la más antigua vencida", () => {
  const plan = makePlan()
  const cargo = payment({ date: day(2026, 10, 5) })
  const item = itemForPayment(plan, cargo)
  assert.equal(
    item?.index,
    1
  )
  assert.deepEqual(restriccionesCuota(plan, cargo.date, cargo.installmentNumber, "pago", item), [])
})

test("si el banco nombra una cuota ya saldada, no se mete en otra", () => {
  // Meterla en la 1 reportaría como cuota 1 lo que el banco llamó cuota 3.
  const plan = makePlan()
  plan.items[2].transactionId = "t3"
  const cargo = payment({ date: day(2026, 10, 5), installmentNumber: 3 })
  const item = itemForPayment(plan, cargo)
  assert.equal(item, null)
  assert.deepEqual(restriccionesCuota(plan, cargo.date, cargo.installmentNumber, "pago", item), [])
})

// WDC-178: cuándo el correo reemplaza una cuota generada a mano («Generar cuota»).

// Crédito de 4 cuotas de $100.000 (vencen 5/8, 5/9, 5/10, 5/11): 1 y 2 del banco, 3 generada a
// mano, 4 pendiente.
function withGenerated3(over: Partial<InstallmentPlan> = {}) {
  const plan = makePlan({
    installmentsCount: 4,
    totalAmount: clp(400_000),
    ...over,
  })
  plan.items[0].transactionId = "banco-1"
  plan.items[1].transactionId = "banco-2"
  plan.items[2].transactionId = "gen-3"
  plan.items[2].manualTransaction = true
  return plan
}

test("Dado la cuota 3 generada a mano y la 4 pendiente, cuando llega sin N° un pago adelantado de la 4 (2 días antes de su vencimiento), entonces no reemplaza la 3", () => {
  const plan = withGenerated3()
  const cargo = payment({ date: day(2026, 11, 3) })
  const item = itemForPayment(plan, cargo)
  assert.equal(item, null)
  assert.deepEqual(restriccionesCuota(plan, cargo.date, cargo.installmentNumber, "pago", item), [])
})

test("Dado la cuota 3 generada a mano, cuando llega sin N° un pago a 3 días de su vencimiento, entonces la reemplaza", () => {
  const plan = withGenerated3()
  const cargo = payment({ date: day(2026, 10, 8) })
  const item = itemForPayment(plan, cargo)
  assert.equal(
    item?.index,
    3
  )
  assert.deepEqual(restriccionesCuota(plan, cargo.date, cargo.installmentNumber, "pago", item), [])
})

test("Dado la cuota 3 generada a mano, cuando llega sin N° un pago a más de 10 días de cualquier vencimiento, entonces no reemplaza nada", () => {
  const plan = withGenerated3()
  const cargo = payment({ date: day(2026, 10, 20) })
  const item = itemForPayment(plan, cargo)
  assert.equal(item, null)
  assert.deepEqual(restriccionesCuota(plan, cargo.date, cargo.installmentNumber, "pago", item), [])
})

test("Dado la cuota 2 generada a mano y la 3 pendiente, cuando llega sin N° un pago cerca del vencimiento de la 3, entonces salda la 3 como siempre", () => {
  const plan = makePlan()
  plan.items[0].transactionId = "banco-1"
  plan.items[1].transactionId = "gen-2"
  plan.items[1].manualTransaction = true
  const cargo = payment({ date: day(2026, 10, 6) })
  const item = itemForPayment(plan, cargo)
  assert.equal(
    item?.index,
    3
  )
  assert.deepEqual(restriccionesCuota(plan, cargo.date, cargo.installmentNumber, "pago", item), [])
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

function restriccionesReemplazo(
  pago: number,
  numero: number | null,
  generada: CuotaCandidata,
  resultado: SeleccionCredito
) {
  const salida = identidadCredito(resultado)
  if (numero === null)
    return restriccionesCredito(pago, null, [generada], salida)
  const debeReemplazar = numero === generada.numero
  return (salida === generada.id) === debeReemplazar &&
    (salida === null || salida === generada.id)
    ? []
    : ["Solo el número de la cuota generada permite superar la tolerancia"]
}

test("Modelo · reemplazo de cuota generada en préstamo cerrado", () => {
  const generada = { id: "cerrado", monto: 100_000, numero: 4 }
  if (
    !isDeepStrictEqual(
      restriccionesReemplazo(140_000, 4, generada, "cerrado"),
      []
    )
  )
    throw new Error("El banco identifica la cuota 4")
  if (
    !isDeepStrictEqual(
      restriccionesReemplazo(140_000, null, generada, null),
      []
    )
  )
    throw new Error("Sin número el máximo es 110.000")
  if (
    !isDeepStrictEqual(
      restriccionesReemplazo(140_000, 3, generada, "cerrado"),
      ["Solo el número de la cuota generada permite superar la tolerancia"]
    )
  )
    throw new Error("La cuota 3 no reemplaza la 4")
})

test("Dado un crédito cerrado con su última cuota generada a mano, cuando llega sin N° el primer correo de otro crédito con otro monto, entonces no lo toma", () => {
  const plan = closedWithGeneratedLast()
  const real = pickLoanPlanFor(
    payment({ amount: clp(254_000), date: day(2026, 11, 6) }),
    [plan]
  )
  assert.deepEqual(
    restriccionesReemplazo(
      254_000,
      null,
      { id: "cerrado", monto: 100_000, numero: 4 },
      real
    ),
    []
  )
  assert.equal(real, null)
})

test("Dado un crédito cerrado con su última cuota generada a mano, cuando llega sin N° un pago de ese monto cerca del vencimiento, entonces lo toma", () => {
  const plan = closedWithGeneratedLast()
  const real = pickLoanPlanFor(
    payment({ amount: clp(103_000), date: day(2026, 11, 6) }),
    [plan]
  )
  assert.deepEqual(
    restriccionesReemplazo(
      103_000,
      null,
      { id: "cerrado", monto: 100_000, numero: 4 },
      real
    ),
    []
  )
})

test("Dado un crédito cerrado con su última cuota generada a mano, cuando llega un pago un año después, con o sin N°, entonces no lo toma", () => {
  const plan = closedWithGeneratedLast()
  const late = day(2027, 11, 5)
  assert.equal(pickLoanPlanFor(payment({ date: late }), [plan]), null)
  assert.equal(
    pickLoanPlanFor(payment({ date: late, installmentNumber: 4 }), [plan]),
    null
  )
})

test("Dado un crédito cerrado con su última cuota generada a mano, cuando llega el correo «cuota 4» dentro del período, entonces lo toma aunque el monto difiera", () => {
  const plan = closedWithGeneratedLast()
  const real = pickLoanPlanFor(
    payment({
      amount: clp(140_000),
      date: day(2026, 11, 20),
      installmentNumber: 4,
    }),
    [plan]
  )
  assert.deepEqual(
    restriccionesReemplazo(
      140_000,
      4,
      { id: "cerrado", monto: 100_000, numero: 4 },
      real
    ),
    []
  )
})

// --- Estado, avance y saldo ---

test("el estado de una cuota distingue registrada, fuera de la app, vencida y por venir", () => {
  const plan = makePlan()
  const hoy = day(2026, 9, 20)
  assert.equal(
    itemStatus(
      makeItem(1, day(2026, 8, 5), clp(1), { transactionId: "t" }),
      hoy,
      plan
    ),
    "paid"
  )
  assert.equal(
    itemStatus(
      makeItem(1, day(2026, 8, 5), clp(1), { paidOutsideApp: true }),
      hoy,
      plan
    ),
    "outside_app"
  )
  assert.equal(itemStatus(plan.items[0], hoy, plan), "overdue")
  assert.equal(itemStatus(plan.items[2], hoy, plan), "upcoming")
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
    throw new Error(
      `4.800.000 menos 1.240.000 debía dejar 3.560.000 CLP, dio ${saldo}`
    )
  const cancelado = formulaSaldo(335_000, [111_666, 111_627, 111_707])
  if (cancelado !== 0)
    throw new Error(
      `Pagos por 335.000 CLP debían cancelar la deuda, quedó ${cancelado}`
    )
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

function formulaComprometido(
  cuotasDelMes: { monto: number; saldada: boolean }[]
) {
  return cuotasDelMes.reduce(
    (total, cuota) => total + (cuota.saldada ? 0 : cuota.monto),
    0
  )
}

test("Fórmula · el comprometido en CLP suma solo las cuotas del mes que siguen pendientes", () => {
  const obtenido = formulaComprometido([
    { monto: 100_000, saldada: true },
    { monto: 90_000, saldada: false },
    { monto: 110_001, saldada: false },
  ])
  if (obtenido !== 200_001)
    throw new Error(
      `90.000 + 110.001 pendientes debían comprometer 200.001 CLP, dio ${obtenido}`
    )
})

test("el comprometido del mes es la cuota que vence ese mes y aún no se paga", () => {
  const plan = makePlan() // cuotas en ago, sep, oct de 2026
  for (const mesDePago of [8, 9]) {
    const esperado = formulaComprometido([{ monto: 100_000, saldada: false }])
    const real = pesos(committedForMonth(plan, mes(2026, mesDePago)))
    assert.equal(
      real,
      esperado,
      `mes ${mesDePago} de 2026, cuota de 100.000 CLP`
    )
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
        schedule(day(2026, 1, 31), 31, 3).map((d) =>
          d.toISOString().slice(0, 10)
        ),
        ["2026-01-31", "2026-02-28", "2026-03-31"],
        tz
      )
      // El 1 a medianoche UTC es el 31 a las 21:00 en Chile: con getters locales caía un mes antes.
      assert.deepEqual(
        schedule(day(2026, 11, 1), 1, 2, 1).map((d) =>
          d.toISOString().slice(0, 10)
        ),
        ["2026-11-01", "2026-12-01"],
        tz
      )
    }
  } finally {
    if (prev === undefined) delete process.env.TZ
    else process.env.TZ = prev
  }
})

// Combinaciones exhaustivas: no dependen del PRNG ni del orden del cronograma.
test("pesos CLP y centavos USD conservan cada cuota en repartos no redondos", () => {
  for (const currency of ["CLP", "USD"] as const) {
    for (let total = 0; total <= 127; total++) {
      for (let count = 1; count <= 12; count++) {
        const entrada = Money.fromMinor(total, currency)
        const real = splitAmount(entrada, count)
        assert.deepEqual(
          restriccionesReparto({ minor: BigInt(total), currency }, count, real),
          [],
          `${total} ${currency}/${count}`
        )
      }
    }
  }
})

test("los vencimientos conservan su mes con bisiestos, siglos y cuota inicial desplazada", () => {
  for (const year of [1900, 2000, 2026, 2028, 2100]) {
    for (let month = 1; month <= 12; month++) {
      for (const dia of [1, 28, 29, 30, 31]) {
        for (const indice of [1, 2, 12]) {
          const inicio = day(year, month, 1)
          const real = schedule(inicio, dia, 15, indice)
          assert.deepEqual(
            restriccionesCronograma(inicio, dia, 15, indice, real),
            [],
            `${year}/${month} día ${dia}, índice ${indice}`
          )
        }
      }
    }
  }
})

test("cada estado y el día exacto conservan la prioridad aunque las cuotas lleguen desordenadas", () => {
  for (let estados = 0; estados < 27; estados++) {
    const plan = makePlan({
      items: [3, 1, 2].map((index) => {
        const estado = Math.floor(estados / 3 ** (index - 1)) % 3
        return makeItem(index, day(2026, 8, 5 + index), clp(100), {
          transactionId: estado === 1 ? `t${index}` : null,
          paidOutsideApp: estado === 2,
        })
      }),
    })
    for (const fecha of [
      day(2026, 8, 5),
      day(2026, 8, 6),
      day(2026, 8, 7),
      day(2026, 8, 8),
      day(2026, 8, 9),
    ]) {
      const real = nextDueItem(plan, fecha)
      assert.deepEqual(
        restriccionesCuota(plan, fecha, null, "vencida", real),
        [],
        `estados ${estados}, ${civil(fecha)}`
      )
    }
  }
})

test("la cuota nombrada y el reemplazo manual respetan ventanas en ambos sentidos y el día civil", () => {
  for (const estado of ["pendiente", "banco", "fuera", "generada"] as const) {
    for (const numero of [null, 1, 2]) {
      for (const desfase of [-32, -31, -11, -10, -1, 0, 1, 10, 11, 31, 32]) {
        const plan = makePlan({
          installmentsCount: 1,
          totalAmount: clp(100),
          items: [
            makeItem(1, day(2026, 8, 5), clp(100), {
              transactionId:
                estado === "banco" || estado === "generada" ? "t1" : null,
              paidOutsideApp: estado === "fuera",
              manualTransaction: estado === "generada",
            }),
          ],
        })
        const fecha = new Date(
          day(2026, 8, 5).getTime() + desfase * 86_400_000 + 86_399_999
        )
        const cargo = payment({ date: fecha, installmentNumber: numero })
        const real = itemForPayment(plan, cargo)
        assert.deepEqual(
          restriccionesCuota(plan, fecha, numero, "pago", real),
          [],
          `${estado}, número ${numero}, desfase ${desfase}`
        )
      }
    }
  }
})

test("Si dos créditos esperan la misma cuota del mismo monto, el número no resuelve el empate", () => {
  const planes = ["a", "b"].map(id => loanPlan(id, 100_000, 1, day(2026, 8, 5)))
  const cargo = payment({ date: day(2026, 9, 5), amount: clp(100_000), installmentNumber: 2 })
  for (const orden of [planes, [...planes].reverse()]) {
    assert.equal(pickLoanItemFor(cargo, orden), null)
  }
})

test("la cercanía y los empates se verifican en combinaciones de tres créditos y ambos órdenes", () => {
  for (const primero of [99, 100, 101]) {
    for (const segundo of [99, 100, 101]) {
      for (const tercero of [99, 100, 101]) {
        const montos = [primero, segundo, tercero]
        const planes = montos.map((monto, i) =>
          makePlan({
            id: `p${i}`,
            items: [makeItem(i + 1, day(2026, 8, 5), clp(monto))],
            tolerancePct: 10,
          })
        )
        const cuotas = montos.map((monto, i) => ({
          id: `p${i}`,
          monto,
          numero: i + 1,
        }))
        for (const monto of [88, 89, 90, 99, 100, 101, 110, 111, 112]) {
          for (const numero of [null, 1, 2, 3, 4]) {
            const cargo = payment({
              amount: clp(monto),
              installmentNumber: numero,
            })
            const real = pickLoanItemFor(cargo, planes)
            assert.deepEqual(
              restriccionesCredito(monto, numero, cuotas, real),
              [],
              JSON.stringify({ montos, monto, numero })
            )
            const inverso = pickLoanItemFor(cargo, [...planes].reverse())
            assert.deepEqual(
              restriccionesCredito(monto, numero, cuotas, inverso),
              []
            )
            for (const elegida of [real, inverso]) {
              if (elegida) assert.equal(elegida.item.index, cuotas.find(c => c.id === elegida.plan.id)?.numero)
            }
          }
        }
      }
    }
  }
})

test("el reparto conserva enteros mayores al rango seguro de Number sin perder el último peso", () => {
  for (const currency of ["CLP", "USD"] as const) {
    for (const minor of [
      BigInt("9007199254740993"),
      BigInt("9007199254741003"),
    ]) {
      for (const cantidad of [1, 2, 3, 48]) {
        const total = Money.fromMinor(minor, currency)
        const real = splitAmount(total, cantidad)
        assert.deepEqual(
          restriccionesReparto({ minor, currency }, cantidad, real),
          [],
          `${minor} ${currency}/${cantidad}`
        )
      }
    }
  }
})

test("entre dos generadas equidistantes se reemplaza la de menor índice, sin depender del orden", () => {
  const plan = makePlan({
    items: [
      makeItem(2, day(2026, 8, 15), clp(100), {
        transactionId: "gen2",
        manualTransaction: true,
      }),
      makeItem(1, day(2026, 8, 5), clp(100), {
        transactionId: "gen1",
        manualTransaction: true,
      }),
    ],
  })
  const cargo = payment({ date: day(2026, 8, 10) })
  const real = itemForPayment(plan, cargo)
  assert.deepEqual(restriccionesCuota(plan, cargo.date, null, "pago", real), [])
  assert.equal(real?.index, 1)
})
