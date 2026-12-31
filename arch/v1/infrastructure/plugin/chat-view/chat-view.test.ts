import { readFileSync } from "node:fs"
import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import assert from "node:assert/strict"
import type {
  BudgetViewDTO,
  InstallmentPlanDTO,
} from "../../../application/finance-use-cases/finance-read.ts"
import type { ThirdPartyFundDTO } from "../../../application/finance-use-cases/third-party-fund-use-cases.ts"
import type { getPeriodPlan } from "../../../application/finance-use-cases/plan-period-use-case.ts"
import { daysOf, periodRange, type PeriodRange } from "../../../../shared/billing-cycle.ts"
import { CHAT_BLOCKS, CHAT_VIEWS, MAX_CHAT_BLOCKS, pluginTools, type ChatBlock } from "../../../../../lib/schemas/plugin.ts"
import { findByName } from "./chat-view-data.ts"
import { chatViewHtml, chatViewResource } from "./chat-view-html.ts"
import {
  budgetView,
  categoryView,
  chatViewText,
  comparedCategories,
  compareView,
  composeView,
  creditView,
  installmentsView,
  monthView,
  noteMissingRate,
  overspendView,
  paceParts,
  pendingPayments,
  pendingView,
  purchaseView,
  sumByCurrency,
  thirdPartyView,
  weeksOf,
  type ChatPeriod,
  type ChatView,
  type Piece,
} from "./chat-view.ts"

function generador(semilla: number) {
  let s = semilla
  return (max: number) => {
    s = (s * 1103515245 + 12345) % 2147483648
    return s % (max + 1)
  }
}
const diciembre: ChatPeriod = {
  year: 2026, month: 12, today: "2026-12-28", range: { start: "2026-12-01", end: "2026-12-31" },
  paceFrequency: "weekly",
}
const pesos = (n: number) => `${n < 0 ? "-" : ""}$${String(Math.abs(n)).replace(/\B(?=(\d{3})+$)/g, ".")}`
const hero = (view: ChatView) => {
  const piece = view.pieces[0]
  if (piece.kind !== "hero") throw new Error("la primera pieza debía ser la cifra principal")
  return piece
}
const seccion = (piece: Piece) => {
  if (piece.kind !== "section") throw new Error("la pieza debía ser una lista")
  return piece
}
const dato = (piece: Extract<Piece, { kind: "hero" }>, label: string) =>
  piece.facts.find((f) => f.label === label)?.value

function presupuesto(over: Partial<BudgetViewDTO> = {}): BudgetViewDTO {
  return {
    categories: [], income: 0, spent: 0, committed: 0, exchangeRateUnavailable: false,
    globalLimit: null, globalLimitFollowsIncome: false, allocated: 0, remainingToAllocate: null,
    capsOverspend: 0, monthOverspend: 0,
    spendable: { amount: 0, margin: 0, plannedLeft: 0, limitedBy: "margin" },
    globalPace: { budget: 0, daily: daysOf(diciembre.range).map(() => 0) },
    ...over,
  }
}
const libre = (amount: number) =>
  presupuesto({ spendable: { amount, margin: amount, plannedLeft: amount, limitedBy: "margin" } })
const categoria = (name: string, limit: number, used: number, committed = 0, inPlan = true) => ({
  id: name, name, type: "expense", icon: null, color: null, description: null, paceEnabled: true,
  limit, used, committed, available: limit - used, free: limit - used - committed, inPlan, status: "bueno",
})

function comprar(libreHoy: number, monto: number) {
  const pieza = hero(purchaseView(libre(libreHoy), monto, diciembre))
  return {
    cifra: pieza.amount.text, sePasa: /te pasas/.test(pieza.label), libre: dato(pieza, "Libre en el período"),
    porDia: pieza.facts.some((f) => /día/.test(f.label)), barra: pieza.bar!.reduce((s, b) => s + b.share, 0),
  }
}

type Compra = { libre: number; monto: number }
type Resultado = { cifra: string; sePasa: boolean; libre?: string; porDia: boolean; barra: number }
function restriccionesCompra({ libre, monto }: Compra, r: Resultado) {
  const queda = libre - monto
  const fallas: string[] = []
  if (r.sePasa !== queda < 0) fallas.push("dice que alcanza cuando no, o al revés")
  if (r.cifra !== pesos(Math.abs(queda))) fallas.push("la cifra no es lo libre menos la compra")
  if (r.libre !== pesos(Math.max(0, libre))) fallas.push("lo libre no es el del período")
  if (r.porDia) fallas.push("inventa un ritmo diario")
  if (Math.abs(r.barra - 100) > 1e-6) fallas.push("la barra no suma el total")
  return fallas
}

test("Modelo · una compra descuenta de lo libre del período y no inventa un ritmo diario", () => {
  const caso = { libre: 251_600, monto: 120_000 }
  const bien = { cifra: "$131.600", sePasa: false, libre: "$251.600", porDia: false, barra: 100 }
  if (!isDeepStrictEqual(restriccionesCompra(caso, bien), [])) throw new Error("el ejemplo a mano debía cumplir")
  if (!isDeepStrictEqual(restriccionesCompra(caso, { ...bien, sePasa: true }), ["dice que alcanza cuando no, o al revés"]))
    throw new Error("debía detectar la respuesta al revés")
})

test("«¿Puedo comprar esto?» responde con lo libre menos la compra, también al borde y ya pasado", () => {
  const azar = generador(290)
  const casos = [[0, 1], [1, 1], [120_000, 120_000], [119_999, 120_000], [120_001, 120_000], [-50_000, 10_000]]
  for (let i = 0; i < 300; i++) casos.push([azar(900_001) - 200_000, 1 + azar(500_003)])
  for (const [libreHoy, monto] of casos) {
    const real = comprar(libreHoy, monto)
    assert.deepEqual(restriccionesCompra({ libre: libreHoy, monto }, real), [], `${libreHoy} − ${monto}`)
  }
})

test("«¿Cómo voy?» dice cuánto queda, o por cuánto te pasaste, y el gasto si el mes ya cerró", () => {
  const cerrado = { ...diciembre, month: 11, range: { start: "2026-11-01", end: "2026-11-30" } }
  const futuro = { ...diciembre, year: 2027, month: 1, range: { start: "2027-01-01", end: "2027-01-31" } }
  const mes = (monto: number, periodo: ChatPeriod) => {
    const datos = libre(monto)
    datos.spent = 777
    datos.globalPace.daily = daysOf(periodo.range).map(() => 0)
    const pieza = hero(monthView(datos, [], periodo))
    return `${pieza.label}: ${pieza.amount.text} en ${pieza.days!.bars.length} días`
  }
  assert.equal(mes(251_600, diciembre), "Te queda para gastar en diciembre: $251.600 en 31 días")
  assert.equal(mes(0, diciembre), "Te queda para gastar en diciembre: $0 en 31 días")
  assert.equal(mes(-1, diciembre), "Te pasaste en diciembre por: $1 en 31 días")
  assert.equal(mes(-1, futuro), "Te faltarían en enero de 2027: $1 en 31 días")
  assert.equal(mes(10, futuro), "Tendrás para gastar en enero de 2027: $10 en 31 días")
  assert.equal(mes(10, cerrado), "Gastaste en noviembre: $777 en 30 días")
})

test("cada categoría dice lo que queda, lo que faltará con lo comprometido o cuánto se pasó", () => {
  const datos = presupuesto({
    capsOverspend: 38_500,
    categories: [
      categoria("Justa", 100, 60, 40), categoria("Libre", 380_000, 312_400), categoria("Pasada", 160_000, 198_500),
      categoria("Faltará", 100, 60, 41), categoria("Sin tope", 0, 5), categoria("Al tope", 100, 100),
    ],
  })
  const filas = Object.fromEntries(seccion(monthView(datos, [], diciembre).pieces[1]).rows.map((r) => [r.name, r.value]))
  assert.deepEqual(filas, {
    Pasada: "Te pasaste $38.500", "Sin tope": "Gasto sin tope", Libre: "Quedan $67.600",
    "Al tope": "Todo asignado", Justa: "Todo asignado", "Faltará": "Te pasarías $1",
  })
  const exceso = overspendView(datos, null, diciembre)
  assert.equal(hero(exceso).label, "Te pasaste en 2 categorías por")
  assert.deepEqual(seccion(exceso.pieces[1]).rows.map((r) => r.name), ["Pasada", "Sin tope"])
})

test("un mes con gasto y sin topes muestra ese gasto, no «sin gastos»", () => {
  const datos = presupuesto({ categories: [categoria("Comida", 0, 18_713, 0, false), categoria("Vacía", 0, 0, 0, false)] })
  assert.deepEqual(seccion(monthView(datos, [], diciembre).pieces[1]).rows.map((r) => [r.name, r.value]), [["Comida", "$18.713"]])
  assert.match(hero(overspendView(datos, null, diciembre)).label, /^Ninguna categoría se pasó/)
})

test("el presupuesto global separa gastado, comprometido y libre, y avisa si juntos superan el tope", () => {
  const global = (spent: number) =>
    hero(budgetView(presupuesto({ globalLimit: 1_450_000, spent, committed: 186_000 }), diciembre)).facts.at(-1)
  assert.deepEqual(global(1_012_400), { label: "Libre", value: "$251.600", tone: "free" })
  assert.deepEqual(global(1_264_000), { label: "Libre", value: "$0", tone: "free" })
  assert.deepEqual(global(1_264_001), { label: "Sobre el tope", value: "$1" })
})

type Plan = Awaited<ReturnType<typeof getPeriodPlan>>
const cuota = (index: number, dueDate: string, status: string, amount = 1000) =>
  ({ id: `${index}`, index, dueDate: `${dueDate}T00:00:00.000Z`, amount, paidAmount: null, status, transaction: null })
const credito = (over: object = {}) => ({
  id: "p", kind: "loan", description: "Notebook", currency: "CLP", installmentsCount: 4, completedAt: null,
  outstanding: 3000, startDate: "2026-10-05", items: [
    cuota(1, "2026-10-05", "paid"), cuota(2, "2026-11-05", "overdue"), cuota(3, "2026-12-30", "upcoming"), cuota(4, "2027-01-05", "upcoming"),
  ], ...over,
}) as unknown as InstallmentPlanDTO
const recurrente = (label: string, date: string, status: string, over: object = {}) =>
  ({ id: label, label, direction: "debit", date, amount: 500, currency: "CLP", status, ...over })
const plan = (recurring: object[], installments: object[] = []) => ({ recurring, installments }) as unknown as Plan

test("«¿Qué me falta pagar?» suma solo lo del período y deja aparte lo de antes, sin cuotas futuras ni ingresos", () => {
  const pagos = pendingPayments(plan([
    recurrente("Luz", "2026-12-12", "pagado"), recurrente("Seguro", "2026-12-26", "esperado"),
    recurrente("Agua", "2026-12-28", "esperado"), recurrente("Sueldo", "2026-12-30", "esperado", { direction: "credit" }),
  ]), [credito()], diciembre)
  const secciones = () => pendingView(pagos, diciembre).pieces.length
  assert.equal(secciones(), 2)
  assert.deepEqual(pagos.map((p) => [p.name, p.date, p.paid, p.late]), [
    ["Notebook", "2026-11-05", false, true], ["Luz", "2026-12-12", true, false], ["Seguro", "2026-12-26", false, false],
    ["Agua", "2026-12-28", false, false], ["Notebook", "2026-12-30", false, false],
  ])
  const [vista, antes] = pendingView(pagos, diciembre).pieces.map(seccion)
  assert.equal(vista.note, "Faltan $2.000")
  assert.deepEqual(vista.rows.map((r) => [r.name, r.detail]), [
    ["Seguro", "Pendiente, se esperaba el 26 dic"], ["Agua", "Por pagar hoy"],
    ["Notebook", "Cuota 3 de 4 · por pagar el 30 dic"], ["Luz", "Pagado"],
  ])
  assert.equal(antes.note, "Aparte, $1.000 por confirmar")
  assert.deepEqual(antes.rows.map((r) => r.detail), ["Cuota 2 de 4 · atrasada, vencía el 5 nov"])
})

test("en un mes cerrado lo comprometido queda por conciliar y no descuenta de lo que sobró", () => {
  const noviembre = { ...diciembre, month: 11, range: { start: "2026-11-01", end: "2026-11-30" } }
  const casa = categoria("Casa", 100_000, 60_000, 50_000)
  const datos = presupuesto({ globalLimit: 100_000, spent: 60_000, committed: 50_000, categories: [casa] })
  const etiqueta = (periodo: ChatPeriod) => {
    const pieza = hero(categoryView({ ...casa, transactions: [] }, [], { name: "Octubre", spent: 0 }, periodo))
    return `${pieza.label}: ${pieza.amount.text}`
  }
  assert.equal(etiqueta(noviembre), "Sobró en Casa: $40.000")
  assert.equal(etiqueta(diciembre), "Con lo por pagar, te pasarías en Casa: $10.000")
  const casaCerrada = hero(categoryView({ ...casa, transactions: [] }, [], { name: "Octubre", spent: 0 }, noviembre))
  assert.equal(dato(casaCerrada, "Por conciliar"), "$50.000")
  const vista = budgetView(datos, noviembre)
  assert.equal(dato(hero(vista), "Libre"), "$40.000")
  assert.equal(dato(hero(vista), "Por conciliar"), "$50.000")
  assert.equal(seccion(vista.pieces[1]).rows[0].value, "Quedan $40.000")
})

test("una compra proyectada no se presenta como deuda", () => {
  const etiqueta = (over: object) => hero(creditView(credito(over), diciembre)).label
  assert.equal(etiqueta({}), "Te falta pagar de Notebook")
  assert.equal(etiqueta({ projected: true, projectedOutstanding: 4000 }), "Proyectado en Notebook")
  assert.match(chatViewText(creditView(credito({ projected: true }), diciembre)), /no es deuda/)
  const sinAviso = credito({ projected: true, items: [cuota(1, "2026-12-05", "upcoming")] })
  const pagos = pendingPayments(plan([], [{ planId: "p" }]), [sinAviso], diciembre)
  assert.deepEqual(seccion(pendingView(pagos, diciembre).pieces[0]).rows.map((r) => r.detail),
    ["Cuota 1 de 4 · proyectada · pendiente, se esperaba el 5 dic"])
})

test("si faltó el tipo de cambio, la pantalla y el texto avisan que los dólares quedaron fuera", () => {
  const texto = (falta: boolean) => chatViewText(noteMissingRate(budgetView(presupuesto(), diciembre), falta))
  const avisa = (falta: boolean) => /dólares quedaron fuera/.test(texto(falta))
  assert.equal(avisa(true), true)
  assert.equal(avisa(false), false)
})

test("lo que falta en pesos y en dólares se informa por separado", () => {
  assert.deepEqual(sumByCurrency([
    { currency: "CLP", amount: 1000 }, { currency: "USD", amount: 0.1 }, { currency: "USD", amount: 0.2 }, { currency: "CLP", amount: 5 },
  ]), [{ currency: "CLP", amount: 1005 }, { currency: "USD", amount: 0.3 }])
  const vista = installmentsView([credito(), credito({ id: "u", currency: "USD", outstanding: 30 })], diciembre)
  assert.equal(seccion(vista.pieces[0]).note, "Faltan $3.000 y US$30,00")
  assert.equal(vista.pieces.length, 3, "un gráfico por moneda")
})

test("los créditos terminados y las compras proyectadas no cuentan como deuda", () => {
  const vista = installmentsView([credito({ completedAt: "2026-12-01", outstanding: 0 }), credito({ projected: true })], diciembre)
  const cuantas = () => seccion(vista.pieces[0]).rows.length
  assert.equal(cuantas(), 0)
  assert.equal(seccion(vista.pieces[0]).empty, "No tienes cuotas por pagar")
})

type Mes = { total: number; byCategory: Record<string, number> }
type Comparacion = { names: Record<string, string>; now: Mes; before: Mes }
function restriccionesComparacion({ now, before }: Comparacion, filas: { now: number; before: number }[]) {
  const suma = (parte: "now" | "before") => filas.reduce((s, r) => s + r[parte], 0)
  return [
    suma("now") !== now.total && "las filas no suman este mes",
    suma("before") !== before.total && "las filas no suman el mes anterior",
    filas.some((r, i) => i > 0 && filas[i - 1].now - filas[i - 1].before < r.now - r.before) && "lo que más subió no va primero",
  ].filter(Boolean)
}

test("Modelo · la comparación reparte el total de cada mes y ordena por lo que más subió", () => {
  const caso = { names: { a: "A" }, now: { total: 30, byCategory: { a: 20 } }, before: { total: 5, byCategory: { a: 5 } } }
  if (!isDeepStrictEqual(restriccionesComparacion(caso, [{ now: 20, before: 5 }, { now: 10, before: 0 }]), []))
    throw new Error("20 + 10 = 30 y 5 + 0 = 5")
  if (!isDeepStrictEqual(restriccionesComparacion(caso, [{ now: 10, before: 0 }, { now: 20, before: 5 }]), ["lo que más subió no va primero"]))
    throw new Error("subir 15 va antes que subir 10")
})

test("comparar meses incluye lo que no tiene categoría y pone primero lo que más subió", () => {
  const azar = generador(12)
  for (let i = 0; i < 200; i++) {
    const mes = () => {
      const byCategory = Object.fromEntries(["a", "b", "c"].filter(() => azar(3)).map((id) => [id, azar(90_001)]))
      return { byCategory, total: Object.values(byCategory).reduce((s, n) => s + n, 0) + azar(1) * azar(9_999) }
    }
    const entrada = { names: { a: "A", b: "B", c: "C" }, now: mes(), before: mes() }
    const filas = comparedCategories(entrada)
    assert.deepEqual(restriccionesComparacion(entrada, filas), [], JSON.stringify(entrada))
  }
})

function restriccionesSemanas({ range }: { range: PeriodRange }, semanas: PeriodRange[]) {
  return [
    semanas[0].start !== range.start && "no parte con el período",
    semanas.some((s, i) => i > 0 && Date.parse(s.start) - Date.parse(semanas[i - 1].end) !== 86_400_000) && "deja huecos o repite días",
    semanas.at(-1)!.end !== range.end && "no termina con el período",
  ].filter(Boolean)
}

test("Modelo · las semanas parten y terminan con el período", () => {
  const caso = { range: { start: "2026-12-01", end: "2026-12-10" } }
  if (!isDeepStrictEqual(restriccionesSemanas(caso, [{ start: "2026-12-01", end: "2026-12-07" }, { start: "2026-12-08", end: "2026-12-10" }]), []))
    throw new Error("7 días + 3 días cubren hasta el 10")
  if (!isDeepStrictEqual(restriccionesSemanas(caso, [{ start: "2026-12-01", end: "2026-12-07" }]), ["no termina con el período"]))
    throw new Error("faltan del 8 al 10")
})

test("las semanas de una categoría cubren el período sin huecos ni repetir días", () => {
  for (let month = 1; month <= 12; month++) {
    const range = periodRange(2026, month, "calendar", {})
    for (const porCiclo of [false, true]) {
      const semanas = weeksOf({ range }, porCiclo)
      assert.deepEqual(restriccionesSemanas({ range }, semanas), [], `${range.start} ${porCiclo}`)
    }
  }
})

test("un gasto confirmado con fecha futura aparece en su semana; las futuras vacías no", () => {
  const hoy = { ...diciembre, today: "2026-12-05" }
  const gastos = [10_000, 0, 5_000, 0, 0]
  const semanas = weeksOf(hoy).map((range, i) => ({ range, spent: gastos[i] }))
  const columnas = () => hero(categoryView({ ...categoria("Casa", 100_000, 15_000), transactions: [] }, semanas, { name: "Noviembre", spent: 0 }, hoy))
    .columns!.map((c) => `${c.label}: ${c.value}`).join(" · ")
  assert.equal(columnas(), "1–6: $10.000 · 14–20: $5.000")
})

test("las semanas del gráfico son las del ritmo de la app: de lunes a domingo, o desde el inicio del ciclo de tarjeta", () => {
  const textos = (porCiclo: boolean) => weeksOf(diciembre, porCiclo).map((s) => `${s.start.slice(8)}-${s.end.slice(8)}`)
  assert.deepEqual(textos(false), ["01-06", "07-13", "14-20", "21-27", "28-31"])
  assert.deepEqual(textos(true), ["01-07", "08-14", "15-21", "22-28", "29-31"])
})

type Ritmo = { activo: boolean; frecuencia: "weekly" | "daily"; tope: number; gastado: number; libre: number; gastadoRitmo: number }
const SUGERENCIA = /al día|Libre|Exceso|Reinicia|Sin margen/
function restriccionesRitmo(r: Ritmo, vista: ChatView) {
  const pieza = hero(vista)
  const nota = pieza.note ?? ""
  if (!r.activo)
    return [
      SUGERENCIA.test(nota) && "sugiere cuánto gastar con el ritmo apagado",
      (!!pieza.columns || !!pieza.days || !!pieza.pace?.current) && "muestra el gráfico con el ritmo apagado",
      dato(pieza, "Tope") !== pesos(r.tope) && "perdió el tope",
      dato(pieza, "Gastado") !== pesos(r.gastado) && "perdió lo gastado",
    ].filter(Boolean)
  const queda = r.libre - r.gastadoRitmo
  const sePaso = r.gastado > r.tope
  const plazo = r.frecuencia === "weekly" ? /semana/ : /hoy/
  return [
    (r.frecuencia === "weekly" ? pieza.columns?.length !== 5 : pieza.days?.bars.length !== 31) && "falta el gráfico del plazo que eligió la persona",
    sePaso && SUGERENCIA.test(nota) && "sugiere gastar en una categoría ya pasada",
    !sePaso && r.libre > 0 && !nota.includes(`: ${pesos(Math.abs(queda))}`) && "la cifra no es la del ritmo de la app",
    !sePaso && r.libre > 0 && !plazo.test(nota) && "no usa el plazo que eligió la persona",
    !sePaso && r.libre > 0 && /Exceso/.test(nota) !== queda < 0 && "dice libre cuando hay exceso, o al revés",
    !sePaso && r.libre <= 0 && !/^Sin margen/.test(nota) && "no avisa que no hay margen",
  ].filter(Boolean)
}
const piezaRitmo = (note: string | undefined, columnas: number): ChatView => ({
  title: "", pieces: [{
    kind: "hero", label: "", amount: { value: 0, currency: "CLP", text: "$0" }, note,
    columns: Array.from({ length: columnas }, () => ({ label: "", value: "", share: 0 })),
    facts: [{ label: "Gastado", value: "$100.000" }, { label: "Tope", value: "$400.000" }],
  }],
})
const conRitmo = (r: Ritmo, por = 0) => categoryView({
  ...categoria("Reserva", r.tope, r.gastado, por), transactions: [], paceEnabled: r.activo,
  pace: r.activo ? {
    frequency: r.frecuencia, start: "2026-12-28", end: "2026-12-31", nextResetDate: "2027-01-01",
    spent: r.gastadoRitmo, budget: r.libre, left: r.libre - r.gastadoRitmo, status: "ok",
  } : null,
}, paceParts({ ...diciembre, paceFrequency: r.frecuencia }, false).map((range) => ({ range, spent: 1_000 })),
{ name: "Noviembre", spent: 0 }, { ...diciembre, paceFrequency: r.frecuencia })

test("Modelo · el ritmo encendido muestra la cifra de la app y el apagado no sugiere gasto ni gráfico", () => {
  const caso: Ritmo = { activo: true, frecuencia: "weekly", tope: 400_000, gastado: 100_000, libre: 300_000, gastadoRitmo: 20_000 }
  if (!isDeepStrictEqual(restriccionesRitmo(caso, piezaRitmo("Libre esta semana: $280.000 · Reinicia el 1 ene", 5)), []))
    throw new Error("300.000 − 20.000 = 280.000 para la semana")
  if (!isDeepStrictEqual(restriccionesRitmo({ ...caso, activo: false }, piezaRitmo("Son $75.000 al día por 4 días", 5)), [
    "sugiere cuánto gastar con el ritmo apagado", "muestra el gráfico con el ritmo apagado",
  ])) throw new Error("debía ver la sugerencia y el gráfico")
})

test("cada categoría respeta su propio ritmo: encendido usa el semanal o diario de la app; apagado no sugiere gasto", () => {
  const azar = generador(313)
  for (let i = 0; i < 400; i++) {
    const tope = 1 + azar(400_000)
    const caso: Ritmo = {
      activo: i % 2 === 0, frecuencia: azar(1) ? "weekly" : "daily", tope, gastado: azar(tope + 50_000),
      libre: azar(4) ? azar(90_001) : 0, gastadoRitmo: azar(120_001),
    }
    const vista = conRitmo(caso)
    assert.deepEqual(restriccionesRitmo(caso, vista), [], JSON.stringify(caso))
  }
})

test("el gasto por día se lee también en texto, y un día que no ha llegado no dice «sin gastos»", () => {
  const vista = (today: string) => {
    const periodo: ChatPeriod = { ...diciembre, today, paceFrequency: "daily" }
    const partes = paceParts(periodo, false).map((range) => ({ range, spent: range.start === "2026-12-05" ? 7_000 : 0 }))
    return categoryView({ ...categoria("Comida", 100_000, 7_000), transactions: [] }, partes, { name: "Noviembre", spent: 0 }, periodo)
  }
  const dia = (today: string, i: number) => hero(vista(today)).days!.bars[i].tip
  assert.equal(dia("2026-12-28", 4), "5 dic: $7.000 gastados")
  assert.equal(dia("2026-12-28", 27), "Hoy: sin gastos")
  assert.equal(dia("2026-12-28", 30), "31 dic: todavía no llega")
  assert.deepEqual(["2026-12-28", "2026-11-20", "2027-01-05"].map((hoy) => hero(vista(hoy)).days!.selected), [27, 0, 30])
  assert.match(chatViewText(vista("2026-12-28")), /\n5 dic: \$7\.000\n/)
})

test("la lista de categorías también dice el ritmo de cada una, y calla en las apagadas", () => {
  const ritmo = (frequency: "weekly" | "daily", budget: number, spent: number) =>
    ({ frequency, start: "2026-12-28", end: "2026-12-31", nextResetDate: "2027-01-01", spent, budget, left: budget - spent, status: "ok" as const })
  const filas = (frequency: "weekly" | "daily") => seccion(budgetView(presupuesto({ categories: [
    { ...categoria("Comida", 100_000, 40_000), pace: ritmo(frequency, 20_000, 5_000) },
    { ...categoria("Salidas", 100_000, 30_000), pace: ritmo(frequency, 10_000, 12_000) },
    { ...categoria("Reserva", 100_000, 20_000), paceEnabled: false },
  ] }), { ...diciembre, paceFrequency: frequency }).pieces[1]).rows
  const detalles = (frequency: "weekly" | "daily") => filas(frequency).map((f) => f.detail)
  assert.deepEqual(detalles("weekly"), [
    "$40.000 de $100.000 · Libre esta semana: $15.000", "$30.000 de $100.000 · Exceso semanal: $2.000", "$20.000 de $100.000",
  ])
  assert.deepEqual(detalles("daily"), [
    "$40.000 de $100.000 · Libre hoy: $15.000", "$30.000 de $100.000 · Exceso de hoy: $2.000", "$20.000 de $100.000",
  ])
  assert.deepEqual(filas("daily").map((f) => [f.pace!.enabled, f.pace!.frequency, f.pace!.current?.left ?? null]), [
    [true, "daily", 15_000], [true, "daily", -2_000], [false, "daily", null],
  ])
})

test("con el ritmo apagado sigue visible lo disponible, el tope y lo por pagar", () => {
  const caso: Ritmo = { activo: false, frecuencia: "weekly", tope: 400_000, gastado: 100_000, libre: 0, gastadoRitmo: 0 }
  const texto = (por: number) => chatViewText(conRitmo(caso, por)).split("\n\n")[0]
  assert.equal(texto(50_000), "Disponible en Reserva: $250.000\nGastado $100.000 · Por pagar $50.000 · Tope $400.000 · Noviembre $0")
  const encendida = chatViewText(conRitmo({ ...caso, activo: true, libre: 90_000, gastadoRitmo: 20_000 }))
  assert.match(encendida, /^Te queda en Reserva: \$300\.000\nLibre esta semana: \$70\.000 · Reinicia el 1 ene\n/)
})

test("encuentra por id, por nombre sin tildes o por parte del nombre, y pregunta si hay más de una", () => {
  const items = [["1", "Supermercado"], ["2", "Súper"], ["3", "Banco Chile Crédito ··7734"], ["4", "Banco Chile Débito ··4821"]]
    .map(([id, name]) => ({ id, name }))
  const buscar = (q: string) => findByName(items, q, (i) => i.name, "una categoría").id
  assert.equal(buscar("1"), "1")
  assert.equal(buscar("SUPER"), "2", "el nombre exacto gana al parcial")
  assert.equal(buscar("mercado"), "1")
  assert.equal(buscar("credito chile"), "3")
  assert.equal(buscar("4821"), "4")
  assert.throws(() => buscar("banco"), /más de una opción.*id 3.*id 4/)
  assert.throws(() => buscar("perros"), /No hay una categoría.*Opciones: Supermercado/)
  assert.throws(() => findByName([], "x", () => "", "una cuenta"), /Todavía no hay ninguna/)
})

test("la herramienta exige lo que cada vista necesita y rechaza lo que no corresponde", () => {
  const tool = pluginTools.lucaplan_mostrar
  const ok = (v: object) => tool.inputSchema.safeParse(v).success
  for (const vista of CHAT_VIEWS) {
    const conNombre = ["categoria", "credito", "cuenta"].includes(vista)
    const deHoy = ["compra", "cuotas", "credito", "cuentas"].includes(vista)
    const base = { vista, ...(conNombre && { nombre: "x" }), ...(vista === "compra" && { monto: 1 }) }
    assert.equal(ok(base), true, vista)
    assert.equal(ok({ vista }), !conNombre && vista !== "compra", `${vista} sin datos`)
    assert.equal(ok({ ...base, year: 2026, month: 11 }), !deHoy, `${vista} de otro mes`)
    assert.equal(ok({ ...base, month: 11 }), false, `${vista} con mes sin año`)
    assert.equal(ok({ ...base, userId: "otro" }), false)
  }
  assert.equal(ok({ vista: "compra", monto: 0 }), false)
  assert.equal(ok({ vista: "compra", monto: 10.5 }), false)
  assert.equal(tool.scope, "finance:read")
  assert.equal(tool.readOnly, true)
})

type Mezcla = { pedidos: ChatBlock[]; fuentes: ChatView[] }
function restriccionesMezcla({ pedidos, fuentes }: Mezcla, { pieces: piezas }: Pick<ChatView, "pieces">) {
  const orden = piezas.map((p) => p.block).filter((b, i, todos) => i === 0 || b !== todos[i - 1])
  const cifras = (p: Piece) =>
    p.kind === "hero" ? [p.amount.text] : p.kind === "cards" ? p.cards.map((c) => c.value) : p.rows.map((r) => r.value)
  const originales = new Set(fuentes.flatMap((v) => v.pieces.flatMap(cifras)))
  return [
    !isDeepStrictEqual(orden, pedidos.filter((b, i) => i === 0 || b !== pedidos[i - 1])) && "no muestra lo pedido en su orden",
    piezas.flatMap(cifras).some((c) => !originales.has(c)) && "muestra una cifra que Luca Plan no calculó",
  ].filter(Boolean)
}

test("Modelo · una pantalla a medida trae solo los bloques pedidos, en su orden y con sus cifras", () => {
  const pieza = (block: ChatBlock, value: string): Piece => ({ block, kind: "section", title: block, rows: [{ name: "x", value }] })
  const caso: Mezcla = { pedidos: ["pagos", "cuotas"], fuentes: [{ title: "", pieces: [pieza("cuotas", "$2"), pieza("pagos", "$1")] }] }
  if (!isDeepStrictEqual(restriccionesMezcla(caso, { pieces: [pieza("pagos", "$1"), pieza("cuotas", "$2")] }), []))
    throw new Error("pagos y después cuotas es lo pedido")
  if (!isDeepStrictEqual(restriccionesMezcla(caso, { pieces: [pieza("cuotas", "$2"), pieza("pagos", "$9")] }), [
    "no muestra lo pedido en su orden", "muestra una cifra que Luca Plan no calculó",
  ])) throw new Error("debía ver el orden cambiado y la cifra inventada")
})

const fuentesDemo = () => {
  const comida = { ...categoria("Comida", 100_000, 130_000), transactions: [] }
  const datos = presupuesto({ globalLimit: 500_000, spent: 130_000, capsOverspend: 30_000, categories: [comida] })
  const pagos = pendingPayments(plan([recurrente("Luz", "2026-12-30", "esperado")]), [credito()], diciembre)
  const vistas = [
    monthView(datos, pagos, diciembre), budgetView(datos, diciembre), purchaseView(libre(90_000), 40_000, diciembre),
    categoryView(comida, [], { name: "Noviembre", spent: 0 }, diciembre), overspendView(datos, null, diciembre),
    pendingView(pagos, diciembre), installmentsView([credito()], diciembre), creditView(credito(), diciembre),
  ]
  return vistas.flatMap((view) =>
    [...new Set(view.pieces.map((p) => p.block))].flatMap((block) => (block ? [{ block, view }] : [])))
}

test("una pantalla a medida muestra solo lo que la persona pidió, en ese orden y con las cifras de Luca Plan", () => {
  const azar = generador(312)
  const fuentes = fuentesDemo()
  for (let i = 0; i < 300; i++) {
    const partes = Array.from({ length: 1 + azar(MAX_CHAT_BLOCKS - 1) }, () => fuentes[azar(fuentes.length - 1)])
    const caso = { pedidos: partes.map((p) => p.block), fuentes: partes.map((p) => p.view) }
    const vista = composeView("Mi mes", partes, diciembre)
    assert.deepEqual(restriccionesMezcla(caso, vista), [], caso.pedidos.join(", "))
  }
})

test("«cuánto me queda, mis cuotas y la comida» sale junto, con su título, también en texto", () => {
  const fuentes = fuentesDemo()
  const partes = (["disponible", "cuotas", "categoria"] as const).map((b) => fuentes.find((f) => f.block === b)!)
  const texto = chatViewText(composeView("Mi mes y la comida", partes, diciembre))
  const lineas = () => texto.split("\n\n").map((p) => p.split("\n")[0])
  assert.deepEqual(lineas(), [
    "Mi mes y la comida", "Te queda para gastar en diciembre: $0", "Cuotas — Faltan $3.000", "Te pasaste en Comida: $30.000",
  ])
})

test("un bloque sin datos lo dice en vez de desaparecer, y avisa si faltaron los dólares", () => {
  const sinCuotas = installmentsView([], diciembre)
  const sinAlza = noteMissingRate(compareView({ names: {}, now: { total: 0, byCategory: {} }, before: { total: 0, byCategory: {} } }, null, "noviembre", diciembre), true)
  const vista = composeView(undefined, [
    { block: "cuotas_por_mes", view: sinCuotas }, { block: "atrasados", view: pendingView([], diciembre) }, { block: "mayor_alza", view: sinAlza },
  ], diciembre)
  const vacios = () => vista.pieces.map((p) => seccion(p).empty)
  assert.deepEqual(vacios(), [
    "No hay cuotas por vencer en los próximos meses", "Nada pendiente de antes", "Ninguna categoría encabeza el alza",
  ])
  assert.equal(vista.heading, undefined)
  assert.match(vista.notice!, /dólares quedaron fuera/)
})

test("una pantalla a medida de otro mes dice de qué mes es, en pantalla y en texto", () => {
  const noviembre = { ...diciembre, month: 11, range: { start: "2026-11-01", end: "2026-11-30" } }
  const encabezado = (titulo: string | undefined, periodo: ChatPeriod) => {
    const vista = composeView(titulo, [{ block: "categorias", view: budgetView(presupuesto(), periodo) }], periodo)
    return chatViewText(vista).split("\n\n")[0].split("\n")
  }
  assert.deepEqual(encabezado("Mis topes", noviembre), ["Mis topes", "Noviembre de 2026"])
  assert.deepEqual(encabezado(undefined, noviembre), ["Noviembre de 2026"])
  assert.deepEqual(encabezado("Mis topes", diciembre), ["Mis topes"])
})

test("la plata de terceros muestra lo apartado de cada persona y lo que falta para cubrirlo", () => {
  const fondo = (party: string, outstanding: number): ThirdPartyFundDTO =>
    ({ id: party, accountId: "a", party, purpose: "Viaje", currency: "CLP", received: outstanding, returned: 0, spent: 0, outstanding, status: "pending" })
  const cuenta = (shortfall: number, funds: ThirdPartyFundDTO[], disconnected: boolean) => ({
    accountId: "a", name: "Vista", bankName: "Banco Uno", currency: "CLP" as const, disconnected, bankBalance: 0, unreflected: 0,
    inBank: 0, reserved: funds.reduce((s, f) => s + f.outstanding, 0), ownCash: 0, shortfall, overdraftUsed: 0, funds,
  })
  const vista = (falta: number, fondos: ThirdPartyFundDTO[], desconectada = false) =>
    seccion(thirdPartyView({ accounts: [cuenta(falta, fondos, desconectada)] }).pieces[0])
  const con = vista(5_000, [fondo("Ana", 20_000), fondo("Luis", 0)])
  const filas = () => con.rows
  assert.deepEqual(filas(), [{ name: "Ana", detail: "Viaje · Banco Uno", value: "$20.000" }])
  assert.equal(con.note, "Apartado $20.000")
  assert.equal(con.more, "Faltan $5.000 en el banco para cubrirla")
  assert.equal(vista(0, []).empty, "No tienes plata de terceros apartada")
  assert.equal(vista(5_000, [fondo("Luis", 0)]).more, undefined, "sin fondos no falta nada por cubrir")
  const antigua = vista(5_000, [fondo("Ana", 20_000)], true)
  assert.match(antigua.rows[0].detail!, /Cuenta desconectada/)
  assert.equal(antigua.more, undefined, "un saldo antiguo no prueba que falte plata")
  const muchos = Array.from({ length: 10 }, (_, i) => fondo(`P${i}`, 1_000))
  assert.equal(vista(0, muchos).more, "Y 2 más en Luca Plan")
})

test("la pantalla a medida exige lo que cada bloque necesita y no deja escribir montos en el título", () => {
  const ok = (v: object) => pluginTools.lucaplan_mostrar.inputSchema.safeParse(v).success
  for (const bloque of CHAT_BLOCKS) {
    const conNombre = ["categoria", "credito", "cuenta", "uso_cuenta"].includes(bloque)
    const deHoy = ["compra", "atrasados", "cuotas", "cuotas_por_mes", "credito", "cuentas", "cuenta", "terceros"].includes(bloque)
    const uno = { bloque, ...(conNombre && { nombre: "x" }), ...(bloque === "compra" && { monto: 1 }) }
    assert.equal(ok({ bloques: [uno] }), true, bloque)
    assert.equal(ok({ bloques: [{ bloque }] }), !conNombre && bloque !== "compra", `${bloque} sin datos`)
    assert.equal(ok({ bloques: [{ ...uno, nombre: "x" }] }), conNombre || bloque === "movimientos", `${bloque} con nombre`)
    assert.equal(ok({ bloques: [{ ...uno, monto: 1 }] }), bloque === "compra", `${bloque} con monto`)
    assert.equal(ok({ bloques: [uno], year: 2026, month: 11 }), !deHoy, `${bloque} de otro mes`)
  }
  const pagos = { bloque: "pagos" }
  assert.equal(ok({}), false)
  assert.equal(ok({ bloques: [] }), false)
  assert.equal(ok({ vista: "mes", bloques: [pagos] }), false)
  assert.equal(ok({ vista: "mes", titulo: "Mi mes" }), false)
  assert.equal(ok({ bloques: [pagos], nombre: "x" }), false)
  assert.equal(ok({ bloques: Array(MAX_CHAT_BLOCKS).fill(pagos) }), true)
  assert.equal(ok({ bloques: Array(MAX_CHAT_BLOCKS + 1).fill(pagos) }), false)
  for (const [titulo, vale] of [["Mi mes de noviembre 2026", true], ["Te quedan $50.000", false], ["Te quedan 50.000", false], ["Usaste el 80 %", false], ["Te quedan 50 mil", false], ["Te queda 1 millón", false], ["Medio millón libre", false], ["Quedan 9500", false], ["Mi familia y yo", true], ["Gastos de Lucas", true], ["Quedan 2000 pesos", false], [" ", false]] as const)
    assert.equal(ok({ titulo, bloques: [pagos] }), vale, titulo)
})

test("un chat sin pantallas recibe en texto las mismas cifras", () => {
  const datos = presupuesto({ globalLimit: 1000, spent: 400, committed: 100, categories: [categoria("Comida", 1000, 400, 100)] })
  const vista = monthView(datos, pendingPayments(plan([recurrente("Agua", "2026-12-30", "esperado")]), [], diciembre), diciembre)
  const texto = chatViewText(vista)
  const cuantas = (parte: string) => texto.split(parte).length - 1
  assert.equal(cuantas("Comida: Quedan $500"), 1)
  for (const cifra of ["$400", "$100", "$1.000", "Comida: Quedan $500", "Agua: $500 (Por pagar el 30 dic)", "0 de 1 pagados"])
    assert.ok(texto.includes(cifra), `falta «${cifra}» en:\n${texto}`)
})

test("la pantalla usa los colores de la app y nunca inserta texto del banco como HTML", () => {
  const html = chatViewHtml("https://lucaplan.cl")
  const veces = (texto: string) => html.split(texto).length - 1
  assert.equal(veces("innerHTML"), 0)
  assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/)
  const css = readFileSync(new URL("../../../../../app/globals.css", import.meta.url), "utf8")
  const bloque = (fuente: string, selector: string) =>
    Object.fromEntries([...(fuente.split(`\n${selector}`)[1] ?? "").split("}")[0].matchAll(/(--[\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]))
  for (const [aqui, app] of [[":root{", ":root {"], [":root.dark{", ".dark {"], [".hero{", ".cobalt {"], [".dark .hero{", ".dark .cobalt {"]]) {
    const propios = bloque(html, aqui)
    assert.ok(Object.keys(propios).length > 0, aqui)
    const deLaApp = bloque(css, app)
    for (const [token, color] of Object.entries(propios)) assert.equal(color, deLaApp[token], `${aqui} ${token}`)
  }
  assert.deepEqual(chatViewResource("https://lucaplan.cl")._meta.ui.csp, { resourceDomains: ["https://lucaplan.cl"] })
})
