// Tipo de cambio para llevar montos en otra moneda a CLP (la base de presupuesto y cálculos).
// El rate viene de infraestructura (dólar observado por fecha); el dominio solo define el contrato
// y la conversión pura. El CLP resultante es un ESTIMADO: el banco factura con su propio cambio.
import { CURRENCY_DECIMALS, Money } from "./money.ts"

export interface ExchangeRateProvider {
  // CLP por 1 USD en la fecha dada (dólar observado; el día hábil más cercano si es finde/feriado).
  // null = no hay dólar observado (la fuente no respondió): nunca se inventa una tasa.
  clpPerUsdAt(date: Date): Promise<number | null>
}

// Convierte un monto a CLP con el rate dado (CLP por unidad de la moneda). Los CLP pasan intactos.
// Se conserva el valor decimal de la tasa hasta redondear el importe final al peso.
export function toClp(amount: Money, clpPerUnit: number): Money {
  if (amount.currency === "CLP") return amount

  // 2,01 × 950 en coma flotante queda justo por debajo de 1909,50.
  // Multiplicar centavos por la tasa como fracción conserva incluso ese medio peso.
  const [coefficient, exponent = "0"] = clpPerUnit.toString().split("e")
  const [integer, fraction = ""] = coefficient.split(".")
  const decimals = CURRENCY_DECIMALS[amount.currency] + fraction.length - Number(exponent)
  const product = amount.minor * BigInt(integer + fraction)
  const ten = BigInt(10)
  if (decimals <= 0) return Money.fromMinor(product * ten ** BigInt(-decimals), "CLP")

  const scale = ten ** BigInt(decimals)
  const pesos = product / scale
  const remainder = product % scale
  const half = scale / BigInt(2)
  // Como Math.round, el empate va hacia +∞, también para montos negativos.
  if (remainder >= half) return Money.fromMinor(pesos + BigInt(1), "CLP")
  if (remainder < -half) return Money.fromMinor(pesos - BigInt(1), "CLP")
  return Money.fromMinor(pesos, "CLP")
}
