import { CURRENCY_DECIMALS, Money } from "./money.ts"

export interface ExchangeRateProvider {
  clpPerUsdAt(date: Date): Promise<number | null>
}

export function toClp(amount: Money, clpPerUnit: number): Money {
  if (amount.currency === "CLP") return amount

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
  if (remainder >= half) return Money.fromMinor(pesos + BigInt(1), "CLP")
  if (remainder < -half) return Money.fromMinor(pesos - BigInt(1), "CLP")
  return Money.fromMinor(pesos, "CLP")
}
