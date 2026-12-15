import assert from "node:assert/strict"
import { test } from "node:test"
import { toClp } from "./exchange.domain.ts"
import { Money, type CurrencyCode } from "./money.ts"

function formulaPesos(
  unidades: number,
  moneda: CurrencyCode,
  tasaEnCentesimas: number
) {
  if (moneda === "CLP") return unidades
  // El producto entero está en diezmilésimas de peso. Sumar medio peso
  // antes de tomar el piso resuelve los empates hacia +∞, incluso en negativos.
  return Math.floor((unidades * tasaEnCentesimas + 5_000) / 10_000)
}

test("Fórmula · convertir USD a CLP redondeando solo al peso final", () => {
  const obtenido = formulaPesos(201, "USD", 95_000)
  if (obtenido !== 1910)
    throw new Error(
      `2,01 USD × 950 = 1909,50 CLP, esperaba 1910 y dio ${obtenido}`
    )

  const negativo = formulaPesos(-107, "USD", 95_000)
  if (negativo !== -1016)
    throw new Error(
      `−1,07 USD × 950 = −1016,50 CLP, esperaba −1016 y dio ${negativo}`
    )

  const debajo = formulaPesos(1, "USD", 94_999)
  const encima = formulaPesos(1, "USD", 95_001)
  if (debajo !== 9 || encima !== 10)
    throw new Error(
      `9,4999 y 9,5001 CLP deben dar 9 y 10, dieron ${debajo} y ${encima}`
    )

  const pesos = formulaPesos(-1910, "CLP", 95_125)
  if (pesos !== -1910)
    throw new Error(`−1910 CLP debían conservarse y dieron ${pesos}`)
})

test("USD 2,01 a 950 pesos por dólar se convierten en 1910 CLP", () => {
  const esperado = formulaPesos(201, "USD", 95_000)
  const compra = Money.of("2.01", "USD")
  const convertido = toClp(compra, 950)
  const real = convertido.toMajor()
  assert.equal(real, esperado)
  assert.equal(convertido.currency, "CLP")
  assert.equal(compra.currency, "USD")
  assert.equal(compra.minor, BigInt(201))
})

test("Un centavo de dólar da 9 o 10 pesos según la tasa quede bajo o sobre 950", () => {
  for (const centavos of [1, -1]) {
    for (const tasa of [94_999, 95_001]) {
      const esperado = formulaPesos(centavos, "USD", tasa)
      const real = toClp(Money.fromMinor(centavos, "USD"), tasa / 100).toMajor()
      assert.equal(
        real,
        esperado,
        `${centavos} centavos USD a ${tasa / 100} CLP`
      )
    }
  }
})

test("Un monto negativo que termina en medio peso se redondea hacia el peso mayor", () => {
  const esperado = formulaPesos(-107, "USD", 95_000)
  const real = toClp(Money.of("-1.07", "USD"), 950).toMajor()
  assert.equal(real, esperado, "−1,07 USD a 950 CLP")
})

test("USD 16,40 a 951,25 pesos por dólar se convierten en 15.601 CLP", () => {
  const esperado = formulaPesos(1640, "USD", 95_125)
  const real = toClp(Money.of("16.40", "USD"), 951.25).toMajor()
  assert.equal(real, esperado)
})

test("Un monto en CLP conserva su moneda y sus pesos sin aplicar la tasa", () => {
  for (const pesos of [-1910, 0, 1910]) {
    const esperado = formulaPesos(pesos, "CLP", 95_125)
    const convertido = toClp(Money.fromMinor(pesos, "CLP"), 951.25)
    const real = convertido.toMajor()
    assert.equal(real, esperado)
    assert.equal(convertido.currency, "CLP")
  }
})

test("La conversión al peso respeta los centavos y los empates en ambos sentidos", () => {
  // A 950 CLP cada monto impar en centavos da un empate exacto.
  for (const tasa of [89_631, 95_000, 95_125, 99_375, 100_001]) {
    for (let centavos = -1000; centavos <= 1000; centavos++) {
      const esperado = formulaPesos(centavos, "USD", tasa)
      const real = toClp(Money.fromMinor(centavos, "USD"), tasa / 100).toMajor()
      assert.equal(
        real,
        esperado,
        `${centavos} centavos USD a ${tasa / 100} CLP`
      )
    }
  }
})
