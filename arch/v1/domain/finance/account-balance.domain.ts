import { CURRENCY_DECIMALS, Money, type CurrencyCode } from "./money.ts"

export type BucketReading = {
  limit: number | null
  available: number | null
  used: number | null
}

export const EMPTY_BUCKET: BucketReading = {
  limit: null,
  available: null,
  used: null,
}

export type BalanceReading = {
  last4: string | null
  cash: number | null
  overdraft: BucketReading
  national: BucketReading
  international: BucketReading
}

export type ResolvedBucket = {
  limitAmount: Money
  used: Money
  available: Money
}

export class AccountBalanceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AccountBalanceError"
  }
}

function amount(value: number, currency: CurrencyCode): Money {
  const decimals = CURRENCY_DECIMALS[currency]
  const text = String(value)
  const dot = text.indexOf(".")
  if (dot !== -1 && text.length - dot - 1 > decimals)
    throw new AccountBalanceError(
      decimals === 0
        ? `El monto ${text} tiene decimales y los pesos no los usan: se leyó mal el separador de miles`
        : `El monto ${text} tiene más de ${decimals} decimales`
    )
  return Money.of(value, currency)
}

export function resolveBucket(
  reading: BucketReading,
  savedLimit: Money | null,
  currency: CurrencyCode
): ResolvedBucket | null {
  const money = (v: number | null) => (v === null ? null : amount(v, currency))
  const available = money(reading.available)
  const used = money(reading.used)
  const limit = savedLimit?.isPositive
    ? savedLimit
    : available && used
      ? available.add(used)
      : money(reading.limit)
  if (!limit) return null

  const resolved: ResolvedBucket | null = available
    ? { limitAmount: limit, available, used: limit.subtract(available) }
    : used
      ? { limitAmount: limit, used, available: limit.subtract(used) }
      : null

  if (!resolved) return null
  if (resolved.limitAmount.isNegative)
    throw new AccountBalanceError("Los montos dan un cupo negativo")
  if (resolved.used.isNegative)
    throw new AccountBalanceError("El disponible supera el cupo total")
  if (resolved.available.isNegative)
    throw new AccountBalanceError("El utilizado supera el cupo total")
  return resolved
}

export function resolveChecking(
  reading: BalanceReading,
  currentOverdraftLimit: Money | null
): { cash: Money; overdraft: ResolvedBucket | null } | null {
  if (reading.cash === null) return null
  const cash = amount(reading.cash, "CLP")
  const overdraft = resolveBucket(
    reading.overdraft,
    currentOverdraftLimit,
    "CLP"
  )
  return { cash, overdraft }
}

