"use client"

import { useRef, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import type { AccountDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import {
  AccountCard,
  accountCardBackground,
  accountTypeLabel,
} from "./account-card"

type Props = { accounts: AccountDTO[]; onOpen: (id: string) => void }

export function AccountWallet({ accounts, onOpen }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const index = Math.max(
    0,
    accounts.findIndex((account) => account.id === selectedId)
  )
  const active = accounts[index]
  if (!active) return null
  const many = accounts.length > 1
  const adjacent = (offset: number) =>
    accounts[(index + accounts.length + offset) % accounts.length]
  const next = adjacent(1)

  return (
    <div role="group" aria-label="Billetera" className="wallet">
      <div
        className="wallet-stack"
        onTouchStart={({ touches }) => {
          start.current =
            touches.length === 1
              ? { x: touches[0].clientX, y: touches[0].clientY }
              : null
        }}
        onTouchCancel={() => {
          start.current = null
        }}
        onTouchEnd={({ changedTouches }) => {
          if (!many || !start.current) return
          const dx = changedTouches[0].clientX - start.current.x
          const dy = changedTouches[0].clientY - start.current.y
          start.current = null
          if (Math.abs(dx) > Math.max(44, Math.abs(dy) * 1.5))
            setSelectedId(adjacent(dx < 0 ? 1 : -1).id)
        }}
      >
        {many && (
          <button
            type="button"
            className="wallet-tab"
            style={accountCardBackground(next)}
            onClick={() => setSelectedId(next.id)}
          >
            <span className="sr-only">Mostrar </span>
            <span className="truncate">{next.bankName || next.name}</span>
            <span className="shrink-0">
              {accountTypeLabel(next.accountType)}{" "}
              {next.cardLast4 && <span className="ml-2">{next.cardLast4}</span>}
            </span>
          </button>
        )}
        <div className="wallet-face" key={active.id}>
          <AccountCard account={active} onClick={() => onOpen(active.id)} />
        </div>
        <div className="wallet-pocket" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>
      {many && (
        <div className="mt-2 flex items-center justify-center gap-2">
          <button
            type="button"
            aria-label="Cuenta anterior"
            className="press grid size-11 shrink-0 place-items-center rounded-md hover:bg-secondary"
            onClick={() => setSelectedId(adjacent(-1).id)}
          >
            <ChevronLeft size={19} />
          </button>
          <span
            aria-live="polite"
            aria-atomic="true"
            className="truncate text-callout text-ink-2"
          >
            {active.name}{" "}
            <span className="tabular ml-1 text-ink-3">
              {index + 1} de {accounts.length}
            </span>
          </span>
          <button
            type="button"
            aria-label="Cuenta siguiente"
            className="press grid size-11 shrink-0 place-items-center rounded-md hover:bg-secondary"
            onClick={() => setSelectedId(next.id)}
          >
            <ChevronRight size={19} />
          </button>
        </div>
      )}
    </div>
  )
}
