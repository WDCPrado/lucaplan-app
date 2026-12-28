import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { monthBars } from "./month-bars.ts"

type Entrada = Parameters<typeof monthBars>[0]
type Salida = {
  bars: { spent: boolean; amount: number }[]
  allowance: number
  pace: number
  diff: number
  top: number
  quedaba: number[]
}

function restriccionesBarras(e: Entrada, s: Salida): string[] {
  const errores: string[] = []
  const n = e.daily.length
  if (s.bars.length !== n) errores.push("una barra por día")
  s.bars.forEach((bar, i) => {
    const pasado = i <= e.lastIndex
    if (bar.spent !== pasado) errores.push(`día ${i + 1}: gastado hasta hoy, disponible después`)
    if (pasado && bar.amount !== e.daily[i]) errores.push(`día ${i + 1}: muestra lo gastado`)
    if (!pasado && bar.amount !== s.allowance) errores.push(`día ${i + 1}: muestra lo disponible por día`)
    if (!pasado && bar.amount > s.top) errores.push(`día ${i + 1}: cabe en el gráfico`)
  })
  const gastos = e.daily.slice(0, e.lastIndex + 1).filter((g) => g > 0)
  const cortados = gastos.filter((g) => g > s.top)
  if (2 * cortados.length > gastos.length) errores.push("solo se cortan las barras fuera de lo común")
  if (gastos.length > 0 && !gastos.some((g) => 4 * g >= s.top) && s.top > Math.max(s.pace, s.allowance)) errores.push("una compra grande no aplasta los demás días")
  if (s.allowance < 0) errores.push("lo disponible por día no es negativo")
  const reparto = s.allowance * e.daysLeft
  if (e.available > 0 && e.daysLeft > 0) {
    if (2 * Math.abs(reparto - e.available) > e.daysLeft) errores.push("lo disponible se reparte entre los días que quedan")
  } else if (s.allowance !== 0) errores.push("sin disponible o sin días no hay cuota diaria")
  if (e.budget > 0 && 2 * Math.abs(s.pace * n - e.budget) > n) errores.push("el ritmo reparte el total en partes iguales")
  if (e.budget <= 0 && s.pace !== 0) errores.push("sin base no hay ritmo")
  if (s.pace > s.top) errores.push("la línea de ritmo cabe en el gráfico")
  s.quedaba.forEach((queda, i) => {
    const antes = i === 0 ? e.budget : s.quedaba[i - 1]
    if (antes - queda !== e.daily[i]) errores.push(`día ${i + 1}: lo que quedaba baja lo gastado ese día`)
  })
  return errores
}

const salidaDe = (e: Entrada): Salida => {
  const { remainingAfter, ...real } = monthBars(e)
  return { ...real, quedaba: Array.from({ length: e.lastIndex + 1 }, (_, i) => remainingAfter(i)) }
}

const ejemplo: Entrada = { daily: [300, 0, 100, 0], budget: 1000, available: 600, lastIndex: 2, daysLeft: 2 }

test("Modelo · cada día muestra lo gastado o la cuota que queda y el ritmo reparte el total", () => {
  const aMano: Salida = {
    bars: [
      { spent: true, amount: 300 },
      { spent: true, amount: 0 },
      { spent: true, amount: 100 },
      { spent: false, amount: 300 },
    ],
    allowance: 300,
    pace: 250,
    diff: -350,
    top: 300,
    quedaba: [700, 700, 600],
  }
  if (!isDeepStrictEqual(restriccionesBarras(ejemplo, aMano), [])) throw new Error("El modelo rechaza la solución resuelta a mano")
  const sinHoy = { ...aMano, allowance: 600, top: 600, bars: aMano.bars.map((b) => (b.spent ? b : { ...b, amount: 600 })) }
  if (!isDeepStrictEqual(restriccionesBarras(ejemplo, sinHoy), ["lo disponible se reparte entre los días que quedan"])) throw new Error("El modelo acepta repartir sin contar hoy")
})

test("El mes muestra lo gastado, la cuota diaria y el ritmo en cualquier combinación", () => {
  assert.deepEqual(restriccionesBarras(ejemplo, salidaDe(ejemplo)), [])
  let semilla = 268
  const azar = (max: number) => {
    semilla = (semilla * 1103515245 + 12345) % 2147483648
    return semilla % max
  }
  for (let caso = 0; caso < 500; caso++) {
    const n = 1 + azar(35)
    const lastIndex = azar(n + 1) - 1
    const daily = Array.from({ length: n }, (_, i) => (i <= lastIndex ? azar(90001) - (azar(9) === 0 ? 40000 : 0) : 0))
    const budget = azar(1500001) - 200000
    const available = budget - daily.reduce((a, b) => a + b, 0)
    const entrada = { daily, budget, available, lastIndex, daysLeft: lastIndex < 0 ? n : n - lastIndex }
    assert.deepEqual(restriccionesBarras(entrada, salidaDe(entrada)), [], JSON.stringify(entrada))
  }
})

test("Una compra de $674.190 se corta para que los días de $20.000 se sigan viendo", () => {
  const daily = [20000, 35000, 20000, 90000, 674190, 0]
  const entrada = { daily, budget: 60000, available: -779190, lastIndex: 4, daysLeft: 2 }
  const real = salidaDe(entrada)
  assert.deepEqual(restriccionesBarras(entrada, real), [])
  assert.equal(real.top, 140000)
  assert.equal(real.bars[4].amount, 674190)
})

test("Con $430.280 para 13 días contando hoy se pueden gastar $33.098 por día y el ritmo era $32.434", () => {
  const daily = [542750, ...Array(29).fill(0)]
  const entrada = { daily, budget: 973030, available: 430280, lastIndex: 17, daysLeft: 13 }
  const real = salidaDe(entrada)
  assert.deepEqual(restriccionesBarras(entrada, real), [])
  assert.equal(real.allowance, 33098)
  assert.equal(real.pace, 32434)
  assert.equal(real.diff, 542750 - 583818)
})
