import assert from "node:assert/strict"
import test from "node:test"
import { isDeepStrictEqual } from "node:util"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { require as requireTsx } from "tsx/cjs/api"
import { calculateFinancialHealth, calculateFinancialOverview } from "./financial-health.ts"

type Plan = Parameters<typeof calculateFinancialHealth>[0]

function formulaMargen({ income, spent, committed = 0, reimbursementAdjustment = 0 }: Plan) {
  // Todo en pesos enteros. La parte del abono que financia una compra deja de ser ingreso libre.
  const ingresoLibre = income - Math.max(0, reimbursementAdjustment)
  return ingresoLibre - spent - committed
}

test("Fórmula · el margen descuenta del ingreso el reembolso aplicado, los gastos y las reservas", () => {
  const plan = { income: 1_000, spent: 800, reimbursementAdjustment: 50 }
  const antes = formulaMargen(plan)
  if (antes !== 150) throw new Error(`1.000 − 50 − 800 debían dejar 150 CLP, dio ${antes}`)
  const despues = formulaMargen({ ...plan, committed: 200 })
  if (despues !== -50) throw new Error(`150 − 200 debían dejar −50 CLP, dio ${despues}`)
  const negativo = formulaMargen({ income: 100, spent: 20, reimbursementAdjustment: -5 })
  if (negativo !== 80) throw new Error(`Un ajuste negativo no aumenta los 80 CLP libres, dio ${negativo}`)
})

// Filas según el plan, columnas según la posición de las cuentas.
const estados = {
  sano:       { libre: "sano",      justa: "al_limite", negativa: "en_deficit" },
  al_limite:  { libre: "al_limite", justa: "al_limite", negativa: "en_deficit" },
  en_deficit: { libre: "en_deficit", justa: "en_deficit", negativa: "en_deficit" },
} as const

function formulaEstado(plan: Plan & { cash?: number; overdraftDebt?: number }) {
  const margen = formulaMargen(plan)
  const situacion = margen < 0 ? "en_deficit"
    : plan.income > 0 && 10 * margen <= plan.income ? "al_limite" : "sano"
  const deuda = plan.overdraftDebt ?? 0
  const caja = plan.cash === undefined ? "libre" : plan.cash < deuda ? "negativa"
    : plan.cash === 0 || deuda > 0 ? "justa" : "libre"
  return estados[situacion][caja]
}

test("Fórmula · el estado considera cuánto ingreso queda libre y si la caja cubre la deuda", () => {
  const vacio = formulaEstado({ income: 0, spent: 0 })
  if (vacio !== "sano") throw new Error(`Plan vacío debía estar sano, dio ${vacio}`)
  const holgado = formulaEstado({ income: 1_000, spent: 899 })
  if (holgado !== "sano") throw new Error(`Con 101 de 1.000 CLP libres esperaba sano, dio ${holgado}`)
  const justo = formulaEstado({ income: 1_000, spent: 900 })
  if (justo !== "al_limite") throw new Error(`Con 100 de 1.000 CLP libres esperaba al_limite, dio ${justo}`)
  const sinMargen = formulaEstado({ income: 1_000, spent: 1_001 })
  if (sinMargen !== "en_deficit") throw new Error(`Con −1 CLP de margen esperaba en_deficit, dio ${sinMargen}`)
  const conLinea = formulaEstado({ income: 1_000, spent: 100, cash: 200, overdraftDebt: 100 })
  if (conLinea !== "al_limite") throw new Error(`Con línea usada y caja positiva esperaba al_limite, dio ${conLinea}`)
  const conDeuda = formulaEstado({ income: 1_000, spent: 100, cash: 80, overdraftDebt: 200 })
  if (conDeuda !== "en_deficit") throw new Error(`Con caja neta de −120 CLP esperaba en_deficit, dio ${conDeuda}`)
})

type Resumen = Pick<ReturnType<typeof calculateFinancialOverview>, "planStatus" | "status" | "balance"> & {
  liquidity: { netPosition: number; status: string }
}

function restriccionesResumen(
  entrada: Parameters<typeof calculateFinancialOverview>[0],
  salida: Resumen
) {
  const { cash, overdraftDebt, ...plan } = entrada
  const errores: string[] = []
  if (salida.balance !== formulaMargen(plan)) errores.push("El margen del plan no cuadra")
  if (salida.planStatus !== formulaEstado(plan)) errores.push("La caja alteró el estado del plan")
  if (salida.status !== formulaEstado(entrada))
    errores.push("El estado conjunto no refleja el plan y la caja")
  if (salida.liquidity.netPosition + overdraftDebt !== cash)
    errores.push("La posición neta más la deuda debe recuperar la caja")
  const signo = cash === overdraftDebt ? "zero" : cash > overdraftDebt ? "positive" : "negative"
  if (salida.liquidity.status !== signo) errores.push("El signo de la posición neta es incorrecto")
  return errores
}

test("Modelo · la deuda puede empeorar el estado general sin restarse del margen del plan", () => {
  const entrada = { income: 1_000, spent: 899, cash: 99, overdraftDebt: 100 }
  const salida: Resumen = {
    planStatus: "sano", status: "en_deficit", balance: 101,
    liquidity: { netPosition: -1, status: "negative" },
  }
  const valida = restriccionesResumen(entrada, salida)
  if (!isDeepStrictEqual(valida, [])) throw new Error(valida.join(", "))
  const doble = restriccionesResumen(entrada, { ...salida, balance: 1 })
  if (!isDeepStrictEqual(doble, ["El margen del plan no cuadra"]))
    throw new Error(`La deuda se descontó de nuevo y el modelo devolvió ${JSON.stringify(doble)}`)
})

test("El estado combina el margen del plan con caja negativa, justa o libre sin mezclar los saldos", () => {
  for (const income of [0, 1, 999, 1_000, 1_001]) {
    for (const spent of [0, 1, 899, 900, 901, 999, 1_000, 1_001]) {
      for (const [cash, overdraftDebt] of [[-1, 0], [0, 0], [1, 0], [99, 100], [100, 100], [101, 100]]) {
        for (const committed of [0, 1, 99]) {
          const entrada = { income, spent, committed, cash, overdraftDebt }
          const real = calculateFinancialOverview(entrada)
          assert.deepEqual(restriccionesResumen(entrada, real), [], JSON.stringify(entrada))
        }
      }
    }
  }
})

test("sano, al límite y en déficit usan todos los ingresos y gastos del plan", () => {
  for (const spent of [899, 900, 1000, 1001]) {
    const input = { income: 1000, spent }
    const esperado = formulaEstado(input)
    const real = calculateFinancialHealth(input)
    assert.equal(real.status, esperado, `${spent} de 1.000 CLP`)
  }
})

test("compromisos cuentan en el medidor y no se duplican", () => {
  const input = { income: 1000, spent: 800, committed: 250 }
  const esperado = formulaMargen(input)
  const antesDeReservas = formulaMargen({ ...input, committed: 0 })
  const estado = formulaEstado(input)
  const real = calculateFinancialHealth(input)
  assert.equal(real.balance, esperado)
  assert.equal(real.projectedBalance, esperado)
  assert.equal(real.status, estado)
  assert.equal(real.projectedStatus, estado)
  assert.equal(real.remainingBeforeCommitments, antesDeReservas)
})

test("sin ingresos no se divide por cero", () => {
  // WDC-171: sin ingresos ni gastos el plan queda «sano» (ver pres-plan-vacio).
  const input = { income: 0, spent: 50 }
  const esperado = formulaEstado(input)
  const real = calculateFinancialHealth(input)
  assert.equal(real.utilization, null)
  assert.equal(real.status, esperado)
})

test("al confirmar un compromiso se reemplaza por gasto, sin contar dos veces", () => {
  const antes = { income: 1000, spent: 700, committed: 250 }
  const despues = { income: 1000, spent: 950, committed: 0 }
  const esperado = formulaMargen(antes)
  const sinReserva = formulaMargen({ ...antes, committed: 0 })
  const pendiente = calculateFinancialHealth(antes)
  assert.equal(pendiente.balance, esperado)
  assert.equal(pendiente.remainingBeforeCommitments, sinReserva)

  const pagado = formulaMargen(despues)
  const confirmado = calculateFinancialHealth(despues)
  assert.equal(confirmado.balance, pagado)
  assert.equal(confirmado.remainingBeforeCommitments, pagado)
  assert.equal(pendiente.balance, confirmado.balance)
  assert.equal(pendiente.utilization, confirmado.utilization)
  assert.equal(pendiente.status, confirmado.status)
})

test("al eliminar un compromiso pendiente desaparece del indicador", () => {
  for (const committed of [250, 0]) {
    const input = { income: 1000, spent: 700, committed }
    const esperado = formulaEstado(input)
    const real = calculateFinancialHealth(input)
    assert.equal(real.status, esperado, `${committed} CLP comprometidos`)
  }
})

test("gastos confirmados siguen contando tras eliminar la recurrente", () => {
  const input = { income: 1000, spent: 1100, committed: 0 }
  const esperado = formulaMargen(input)
  const estado = formulaEstado(input)
  const real = calculateFinancialHealth(input)
  assert.equal(real.status, estado)
  assert.equal(real.balance, esperado)
})

test("reembolso planificado financia el gasto una sola vez", () => {
  const input = { income: 1040000, spent: 20000, committed: 0, reimbursementAdjustment: 40000 }
  const esperado = formulaMargen(input)
  const gastoProyectado = input.income - esperado
  const real = calculateFinancialHealth(input)
  assert.equal(real.balance, esperado)
  assert.equal(real.remainingBeforeCommitments, esperado)
  assert.equal(real.projectedSpent, gastoProyectado)

  const ajusteNegativo = { income: 100, spent: 20, reimbursementAdjustment: -5 }
  const sinAjuste = formulaMargen(ajusteNegativo)
  const negativo = calculateFinancialHealth(ajusteNegativo)
  assert.equal(negativo.balance, sinAjuste)
})

test("plan cubierto no oculta corriente negativa ni descuenta la deuda dos veces", () => {
  const plan = { income: 1000000, spent: 200000, committed: 300000 }
  const input = { ...plan, cash: 80000, overdraftDebt: 200000 }
  const esperado = formulaMargen(plan)
  const antesDeReservas = formulaMargen({ ...plan, committed: 0 })
  const estadoPlan = formulaEstado(plan)
  const estado = formulaEstado(input)
  const neto = input.cash - input.overdraftDebt
  const real = calculateFinancialOverview(input)
  assert.equal(real.planStatus, estadoPlan)
  assert.equal(real.status, estado)
  assert.equal(real.projectedStatus, estado)
  assert.equal(real.balance, esperado)
  assert.equal(real.remainingBeforeCommitments, antesDeReservas)
  assert.equal(real.liquidity.netPosition, neto)
  assert.equal(real.liquidity.basis, "latest_recorded_balances")
})

test("Quedan usa todos los ingresos planificados menos gasto real, antes de reservas", () => {
  const input = { income: 2321762, spent: 405276, reimbursementAdjustment: 103853, committed: 1508533 }
  const sinReservas = { ...input, committed: 0 }
  const esperado = formulaMargen(input)
  const antesDeReservas = formulaMargen(sinReservas)
  const estado = formulaEstado(input)
  const real = calculateFinancialHealth(input)
  assert.equal(real.remainingBeforeCommitments, antesDeReservas)
  assert.equal(real.projectedBalance, esperado)
  assert.equal(real.balance, esperado)
  assert.equal(real.status, estado)
  const sinCompromisos = calculateFinancialHealth(sinReservas)
  assert.equal(sinCompromisos.remainingBeforeCommitments, antesDeReservas)
})

test("el restante antes de compromisos conserva cero y déficit reales", () => {
  for (const input of [
    { income: 0, spent: 0, committed: 100 },
    { income: 100, spent: 100 },
    { income: 100, spent: 120, committed: 50 },
    { income: 0, spent: 50 },
  ]) {
    const esperado = formulaMargen({ ...input, committed: 0 })
    const real = calculateFinancialHealth(input)
    assert.equal(real.remainingBeforeCommitments, esperado, JSON.stringify(input))
  }
})

test("caja cero o línea utilizada impiden sano aunque el plan esté cubierto", () => {
  const base = { income: 1000, spent: 100, cash: 0, overdraftDebt: 0 }
  for (const input of [
    base,
    { ...base, cash: 200, overdraftDebt: 100 },
    { ...base, cash: 200 },
    { ...base, cash: 200, spent: 1001 },
  ]) {
    const esperado = formulaEstado(input)
    const real = calculateFinancialOverview(input)
    assert.equal(real.status, esperado, JSON.stringify(input))
  }
})

test("disp-titular-margen: el margen del titular sigue siendo ingresos − gastado − comprometido, pero la cifra grande del Inicio es el disponible para gastar que manda el servidor", () => {
  const base = { income: 1000000, spent: 300000, committed: 400000, reimbursementAdjustment: 0, cash: 500000, overdraftDebt: 0 }
  for (const input of [
    base,
    { ...base, spent: 600000 },
    { ...base, spent: 600001 },
    { ...base, reimbursementAdjustment: 50000 },
  ]) {
    const esperado = formulaMargen(input)
    const real = calculateFinancialOverview(input)
    assert.equal(real.balance, esperado, JSON.stringify(input))
  }
  // Quedan $300.000 de los ingresos, pero las categorías solo permiten gastar $120.000.
  const { PeriodSummary }: typeof import("../components/finance/month-status") =
    requireTsx("../components/finance/month-status.tsx", import.meta.url)
  const period = { year: 2026, month: 10 }
  const html = renderToStaticMarkup(createElement(PeriodSummary, {
    period, current: period, status: "current", daysLeft: 3, globalLimit: 1_000_000,
    plan: {
      income: 1_000_000,
      spent: 300_000,
      committed: 400_000,
      spendable: { amount: 120_000, margin: 300_000, plannedLeft: 120_000, limitedBy: "plan" },
    },
  }))
  const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")
  assert.match(text, /Disponible del plan Cierra en 2 días \$120\.000/)
  assert.match(text, /Margen del período \$300\.000/)
  assert.match(text, /topes/)
})

test("pres-plan-vacio: sin ingresos ni gastos el plan queda «sano», no «Plan al límite»", () => {
  const vacio = { income: 0, spent: 0 }
  const esperado = formulaEstado(vacio)
  const real = calculateFinancialOverview({ ...vacio, cash: 100000, overdraftDebt: 0 })
  assert.equal(real.planStatus, esperado)
  for (const input of [vacio, { ...vacio, spent: 1 }, { ...vacio, committed: 1 }]) {
    const estado = formulaEstado(input)
    const plan = calculateFinancialHealth(input)
    assert.equal(plan.status, estado, JSON.stringify(input))
  }
})

test("Cuentas muestra el saldo neto de hoy con su signo aunque el plan tenga margen", () => {
  const { NetBalanceButton }: typeof import("../components/finance/liquidity-detail-modal") =
    requireTsx("../components/finance/liquidity-detail-modal.tsx", import.meta.url)
  const etiquetas = [-120_000, 0, 80_000].map((netPosition) => {
    const summary = { activeCash: 80_000, overdraftDebt: 80_000 - netPosition, netPosition }
    const html = renderToStaticMarkup(createElement(NetBalanceButton, { summary, onClick() {} }))
    return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
  })
  assert.deepEqual(etiquetas, ["Saldo neto hoy -$120.000", "Saldo neto hoy $0", "Saldo neto hoy $80.000"])
})

test("Sin topes, el lector de pantalla explica solo el margen del período", () => {
  const { PlanSummary }: typeof import("../components/finance/financial-health-meter") =
    requireTsx("../components/finance/financial-health-meter.tsx", import.meta.url)
  const html = renderToStaticMarkup(createElement(PlanSummary, {
    income: 100_000, spent: 20_000, committed: 10_000,
    spendable: { amount: 70_000, margin: 70_000, plannedLeft: 0, limitedBy: "margin" },
  }))
  assert.equal(html.includes("margen de tus ingresos"), true)
  assert.doesNotMatch(html, /topes|categorías/)
})
