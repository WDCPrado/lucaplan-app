import { test } from "node:test"
import assert from "node:assert/strict"
import { CurrencyMismatchError, Money, type CurrencyCode } from "./money.ts"

// Importe descompuesto a mano para no depender del parser de Money.
function unidadesMinimas(unidades: number, centavos: number, moneda: CurrencyCode) {
  return BigInt(moneda === "USD" ? unidades * 100 + centavos : unidades)
}

test("Fórmula · un dólar son cien centavos y un peso ya es la unidad mínima", () => {
  const usd = unidadesMinimas(19, 10, "USD")
  if (usd !== BigInt(1910)) throw new Error(`USD 19,10 debía dar 1910 centavos, dio ${usd}`)
  const clp = unidadesMinimas(19_005, 0, "CLP")
  if (clp !== BigInt(19_005)) throw new Error(`CLP 19.005 debía dar 19005 pesos, dio ${clp}`)
})

test("Money: CLP sin decimales, USD con 2", () => {
  const pesos = unidadesMinimas(19_005, 0, "CLP")
  const centavos = unidadesMinimas(19, 10, "USD")
  assert.equal(Money.of(19_005, "CLP").minor, pesos)
  assert.equal(Money.of("19.10", "USD").minor, centavos)
  assert.equal(Money.of(19.1, "USD").minor, centavos)
  for (const [entero, fraccion] of [[0, 1], [1, 7], [2, 1], [99, 99]]) {
    const esperado = unidadesMinimas(entero, fraccion, "USD")
    const decimal = `${entero}.${String(fraccion).padStart(2, "0")}`
    const real = Money.of(decimal, "USD")
    assert.equal(real.minor, esperado, decimal)
    assert.equal(real.toDecimalString(), decimal)
  }
})

test("Una devolución conserva el signo y cada centavo al leer y guardar el importe", () => {
  for (const entero of [0, 1, 19, 1_003]) {
    for (let fraccion = 0; fraccion < 100; fraccion++) {
      const texto = `-${entero}.${String(fraccion).padStart(2, "0")}`
      const esperado = unidadesMinimas(-entero, -fraccion, "USD")
      const real = Money.of(texto, "USD")
      assert.equal(real.minor, esperado, texto)
      assert.equal(real.toDecimalString(), esperado === BigInt(0) ? "0.00" : texto)
    }
  }
})

function suma(a: number, monedaA: CurrencyCode, b: number, monedaB: CurrencyCode) {
  return monedaA === monedaB ? a + b : /distinta moneda/
}

test("Fórmula · la suma solo está definida en una misma moneda", () => {
  const total = suma(1_000, "CLP", 500, "CLP")
  if (total !== 1_500) throw new Error(`Se esperaban 1.500 CLP, se obtuvo ${total}`)
  if (!(suma(1_000, "CLP", 1, "USD") instanceof RegExp))
    throw new Error("No existe una suma directa de pesos y dólares")
})

test("Money: suma misma moneda", () => {
  const esperado = suma(1_000, "CLP", 500, "CLP")
  const total = Money.of(1_000, "CLP").add(Money.of(500, "CLP"))
  assert.equal(total.toMajor(), esperado)
})

test("Money: mezclar CLP + USD lanza error", () => {
  const esperado = suma(1_000, "CLP", 1, "USD")
  if (typeof esperado === "number") throw new Error("Se esperaba un rechazo por moneda")
  assert.throws(() => Money.of(1_000, "CLP").add(Money.of(1, "USD")), esperado)
  const pesos = Money.of(1_000, "CLP")
  const dolares = Money.of(1, "USD")
  for (const [a, b] of [[pesos, dolares], [dolares, pesos]]) {
    assert.throws(() => a.add(b), CurrencyMismatchError)
    assert.throws(() => a.subtract(b), CurrencyMismatchError)
    assert.throws(() => a.compare(b), CurrencyMismatchError)
  }
})

function signo(pesos: number) {
  return Math.sign(pesos)
}

test("Fórmula · deuda, saldo nulo y saldo a favor tienen signos distintos", () => {
  const deuda = signo(-100_000)
  if (deuda !== -1) throw new Error(`Una deuda debía tener signo -1, dio ${deuda}`)
})

test("Money: signo y cero", () => {
  for (const pesos of [-100_000, 0, 1]) {
    const esperado = signo(pesos)
    const monto = Money.of(pesos, "CLP")
    const real = monto.compare(Money.zero("CLP"))
    assert.equal(real, esperado)
    assert.equal(monto.isNegative, esperado < 0)
    assert.equal(monto.isZero, esperado === 0)
    assert.equal(monto.isPositive, esperado > 0)
  }
})
