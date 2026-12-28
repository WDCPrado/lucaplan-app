import { Money } from "../../domain/finance/money.ts"

export type BucketAmounts = {
  limitAmount: Money
  used: Money
  available: Money
}

function max(a: Money, b: Money): Money {
  return a.compare(b) >= 0 ? a : b
}

export function applyDebitToCash(
  cash: BucketAmounts,
  overdraft: BucketAmounts | null,
  amount: Money
): { cash: BucketAmounts; overdraft: BucketAmounts | null } {
  const zero = Money.zero(amount.currency)
  const remaining = cash.available.subtract(amount)
  if (!overdraft || cash.available.isNegative || remaining.compare(zero) >= 0) {
    return { cash: { ...cash, available: remaining }, overdraft }
  }
  const excess = remaining.negate()
  const used = overdraft.used.add(excess)
  return {
    cash: { ...cash, available: zero },
    overdraft: {
      ...overdraft,
      used,
      available: overdraft.limitAmount.subtract(used),
    },
  }
}

export function applyInternalCredit(
  cash: BucketAmounts,
  overdraft: BucketAmounts | null,
  amount: Money
): { cash: BucketAmounts; overdraft: BucketAmounts | null } {
  return {
    cash: { ...cash, available: cash.available.add(amount) },
    overdraft,
  }
}

export function applyCreditToCash(
  cash: BucketAmounts,
  overdraft: BucketAmounts | null,
  amount: Money
): { cash: BucketAmounts; overdraft: BucketAmounts | null } {
  if (!overdraft || !overdraft.used.isPositive)
    return applyInternalCredit(cash, overdraft, amount)
  const toLine = overdraft.used.compare(amount) < 0 ? overdraft.used : amount
  return {
    cash: { ...cash, available: cash.available.add(amount.subtract(toLine)) },
    overdraft: applyInternalPayment(overdraft, toLine),
  }
}

export function applyOverdraftDraw(
  cash: BucketAmounts,
  overdraft: BucketAmounts | null,
  amount: Money
): { cash: BucketAmounts; overdraft: BucketAmounts | null } {
  return {
    cash: { ...cash, available: cash.available.add(amount) },
    overdraft: overdraft && applyCreditPurchase(overdraft, amount),
  }
}

export function applyOverdraftPayment(
  cash: BucketAmounts,
  overdraft: BucketAmounts | null,
  amount: Money
): { cash: BucketAmounts; overdraft: BucketAmounts | null } {
  return {
    cash: { ...cash, available: cash.available.subtract(amount) },
    overdraft: overdraft && applyInternalPayment(overdraft, amount),
  }
}

export function applyCreditPurchase(
  bucket: BucketAmounts,
  amount: Money
): BucketAmounts {
  const used = bucket.used.add(amount)
  return { ...bucket, used, available: bucket.limitAmount.subtract(used) }
}

export function applyInternalPayment(
  bucket: BucketAmounts,
  amount: Money
): BucketAmounts {
  const used = max(bucket.used.subtract(amount), Money.zero(amount.currency))
  return { ...bucket, used, available: bucket.limitAmount.subtract(used) }
}


