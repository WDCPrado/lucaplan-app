import type {
  Account,
  BalanceBucket,
} from "../../domain/finance/finance.domain.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import {
  custodyPosition,
  fundTotals,
  unreflectedDeposits,
  type ThirdPartyFund,
} from "../../domain/finance/third-party-fund.domain.ts"
import { todayKey } from "../../../shared/today.ts"

const CURRENCIES: CurrencyCode[] = ["CLP", "USD"]

export type CurrencyPosition = {
  currency: CurrencyCode
  cash: number
  overdraftUsed: number
  overdraftAvailable: number
  cardDebt: number
  cardAvailable: number
  otherBalances: number
  thirdPartyFunds: number
  ownCash: number
  ownOtherBalances: number
}

export function accountCash(
  account: Pick<Account, "id" | "accountType" | "balance" | "currency">,
  buckets: BalanceBucket[]
): { cash: Money; overdraftUsed: Money; overdraftAvailable: Money } {
  const own = buckets.filter((b) => b.accountId === account.id)
  const zero = Money.zero(account.currency)
  const cash = own.find((b) => b.kind === "cash")
  const line = own.find((b) => b.kind === "overdraft")
  if (cash)
    return {
      cash: cash.available,
      overdraftUsed: line?.used ?? zero,
      overdraftAvailable: line?.available ?? zero,
    }
  return account.accountType === "checking" && account.balance.isNegative
    ? { cash: zero, overdraftUsed: account.balance.negate(), overdraftAvailable: zero }
    : { cash: account.balance, overdraftUsed: zero, overdraftAvailable: zero }
}

export function accountCustody(
  account: Pick<Account, "id" | "accountType" | "balance" | "currency" | "reconciledUntil">,
  buckets: BalanceBucket[],
  funds: readonly ThirdPartyFund[]
) {
  const own = funds.filter((f) => f.accountId === account.id)
  return custodyPosition({
    bankBalance: accountCash(account, buckets).cash,
    unreflected: unreflectedDeposits(
      own,
      account.currency,
      account.reconciledUntil ? todayKey(account.reconciledUntil) : null
    ),
    reserved: own.reduce((sum, f) => sum.add(fundTotals(f).outstanding), Money.zero(account.currency)),
  })
}

export function currencyPositions(
  accounts: Account[],
  buckets: BalanceBucket[],
  funds: readonly ThirdPartyFund[] = []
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
        thirdPartyFunds: Money.zero(currency),
        ownCash: Money.zero(currency),
        ownOtherBalances: Money.zero(currency),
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
    const custody = accountCustody(account, own, funds)
    add(account.currency, "thirdPartyFunds", custody.reserved)
    if (account.accountType === "checking") {
      const { cash, overdraftUsed, overdraftAvailable } = accountCash(account, own)
      add(cash.currency, "cash", cash)
      add(cash.currency, "ownCash", custody.ownCash)
      add(overdraftUsed.currency, "overdraftUsed", overdraftUsed)
      add(overdraftAvailable.currency, "overdraftAvailable", overdraftAvailable)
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
    } else {
      add(account.currency, "otherBalances", account.balance)
      add(account.currency, "ownOtherBalances", account.balance.subtract(custody.reserved).add(custody.unreflected))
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
    thirdPartyFunds: p.thirdPartyFunds.toMajor(),
    ownCash: p.ownCash.toMajor(),
    ownOtherBalances: p.ownOtherBalances.toMajor(),
  }))
}
