"use client"

import { HandCoins } from "lucide-react"
import { THIRD_PARTY_KIND } from "@/arch/v1/domain/finance/third-party-fund.domain"
import { createContext, useContext, useMemo } from "react"
import type { AccountDTO, CategoryDTO, TransactionDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { bankLetter, usageArc } from "@/lib/movement-badge"
import { spendingColors } from "@/lib/spending-colors"
import { accountCardBackground, accountTypeLabel } from "./account-card"
import { IconTile } from "./blocks"
import { CategoryIcon } from "./category-icons"

type Lookup = { accounts: Map<string, AccountDTO>; categories: Map<string, CategoryDTO>; closed: boolean }

const MovementLookup = createContext<Lookup | null>(null)

export function MovementLookupProvider({
  accounts,
  categories,
  closed,
  children,
}: {
  closed: boolean
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  children: React.ReactNode
}) {
  const value = useMemo(
    () => ({
      accounts: new Map(accounts.map((a) => [a.id, a])),
      categories: new Map(categories.map((c) => [c.id, c])),
      closed,
    }),
    [accounts, categories, closed]
  )
  return <MovementLookup.Provider value={value}>{children}</MovementLookup.Provider>
}

export const usePeriodClosed = () => useContext(MovementLookup)?.closed ?? false

const FRAME = "M22 2H31A11 11 0 0 1 42 13V31A11 11 0 0 1 31 42H13A11 11 0 0 1 2 31V13A11 11 0 0 1 13 2Z"

function UsageFrame({ category, closed }: { category: CategoryDTO; closed: boolean }) {
  const arc = usageArc(category, closed)
  if (!arc) return null
  const line = { d: FRAME, pathLength: 100, fill: "none", strokeWidth: 2.5 }
  return (
    <>
      <svg aria-hidden viewBox="0 0 44 44" className="absolute inset-0 size-full">
        <path {...line} stroke="var(--surface-3)" />
        {arc.committed > 0 && (
          <path {...line} stroke="var(--committed)" strokeDasharray={`${arc.committed} 100`} strokeDashoffset={-arc.used} />
        )}
        {arc.used > 0 && (
          <path {...line} stroke={spendingColors(category.used, category.limit).stroke} strokeDasharray={`${arc.used} 100`} />
        )}
      </svg>
      <span className="sr-only">{arc.label}. </span>
    </>
  )
}

function CardBadge({ account }: { account: AccountDTO }) {
  const bank = account.bankName || account.name
  return (
    <>
      <span
        aria-hidden
        className="absolute -top-1 -right-0.5 grid h-4 w-6 place-items-center rounded-[4px] text-[0.625rem] leading-none font-bold text-white outline-1 -outline-offset-1 outline-white/30 ring-2 ring-background"
        style={accountCardBackground(account)}
      >
        {bankLetter(bank)}
      </span>
      <span className="sr-only">
        {accountTypeLabel(account.accountType)} {bank}
        {account.cardLast4 && ` terminación ${account.cardLast4.slice(-4)}`}.{" "}
      </span>
    </>
  )
}

export function MovementIcon({ tx }: { tx: TransactionDTO }) {
  const lookup = useContext(MovementLookup)
  const category = tx.categoryId ? lookup?.categories.get(tx.categoryId) : undefined
  const account = lookup?.accounts.get(tx.accountId)
  return (
    <span className="relative grid size-11 place-items-center">
      <IconTile color={tx.categoryColor ?? undefined}>
        {tx.internalKind === THIRD_PARTY_KIND
          ? <HandCoins aria-hidden />
          : <CategoryIcon icon={tx.categoryIcon} size={18} />}
      </IconTile>
      {lookup && category && <UsageFrame category={category} closed={lookup.closed} />}
      {account && <CardBadge account={account} />}
    </span>
  )
}
