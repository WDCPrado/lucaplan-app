import type {
  Account,
  BalanceBucket,
} from "../../domain/finance/finance.domain.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"

const CURRENCIES: CurrencyCode[] = ["CLP", "USD"]

export type CurrencyPosition = {
  currency: CurrencyCode
  cash: number
  overdraftUsed: number
  overdraftAvailable: number
  cardDebt: number
  cardAvailable: number
  otherBalances: number
}

export function currencyPositions(
  accounts: Account[],
  buckets: BalanceBucket[]
): CurrencyPosition[] {
  const pos = new Map(
    CURRENCIES.map((currency) => [
      currency,
      {
        currency,
        cash: Money.zero(currency),
        overdraftUsed: Money.zero(currency),
        overdraftAvailable: Money.zero(currency),
        cardDebt: Money.zero(currency),
        cardAvailable: Money.zero(currency),
        otherBalances: Money.zero(currency),
      },
    ])
  )
  const add = (
    currency: CurrencyCode,
    field: Exclude<keyof CurrencyPosition, "currency">,
    amount: Money
  ) => {
    const p = pos.get(currency)
    if (p) p[field] = p[field].add(amount)
  }
  for (const account of accounts) {
    const own = buckets.filter((b) => b.accountId === account.id)
    const zero = Money.zero(account.currency)
    if (account.accountType === "checking") {
      const cash = own.find((b) => b.kind === "cash")
      const od = own.find((b) => b.kind === "overdraft")
      if (cash) {
        add(cash.currency, "cash", cash.available)
        if (od) {
          add(od.currency, "overdraftUsed", od.used)
          add(od.currency, "overdraftAvailable", od.available)
        }
      } else if (account.balance.isNegative) {
        add(account.currency, "overdraftUsed", account.balance.negate())
      } else {
        add(account.currency, "cash", account.balance)
      }
    } else if (account.accountType === "credit_card") {
      const cards = own.filter(
        (b) => b.kind === "credit_national" || b.kind === "credit_international"
      )
      if (cards.length > 0)
        for (const b of cards) {
          add(b.currency, "cardDebt", b.used)
          add(b.currency, "cardAvailable", b.available)
        }
      else if (account.balance.isNegative)
        add(account.currency, "cardDebt", account.balance.negate())
    } else if (account.accountType === "credit_line") {
      if (account.balance.isNegative)
        add(account.currency, "overdraftUsed", account.balance.negate())
    } else if (account.balance.compare(zero) !== 0) {
      add(account.currency, "otherBalances", account.balance)
    }
  }
  return [...pos.values()].map((p) => ({
    currency: p.currency,
    cash: p.cash.toMajor(),
    overdraftUsed: p.overdraftUsed.toMajor(),
    overdraftAvailable: p.overdraftAvailable.toMajor(),
    cardDebt: p.cardDebt.toMajor(),
    cardAvailable: p.cardAvailable.toMajor(),
    otherBalances: p.otherBalances.toMajor(),
  }))
}
