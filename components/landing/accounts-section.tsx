"use client"

import { useState } from "react"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import { AccountWallet } from "@/components/finance/account-wallet"
import { ModalDataRow, ResponsiveModal } from "@/components/ui/responsive-modal"
import { formatMoney } from "@/lib/finance-format"
import { accounts } from "./landing-data"
import styles from "./landing.module.css"

const bucketNames: Record<string, string> = {
  credit_national: "Cupo nacional",
  credit_international: "Cupo internacional",
  cash: "Saldo disponible",
  overdraft: "Sobregiro disponible",
}

export function AccountsSection() {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const account = accounts.find((account) => account.id === selectedId)
  return (
    <section
      id="tarjetas"
      className={`${styles.wrap} ${styles.section} ${styles.spread}`}
    >
      <div data-story>
        <h2 className={styles.title}>Cada cupo en su moneda</h2>
        <p className={styles.lead}>
          El cupo nacional se muestra en pesos y el internacional en dólares.
          Abre una tarjeta de ejemplo para revisar cuánto queda de cada uno.
        </p>
      </div>
      <div data-story className="w-full max-w-md justify-self-center">
        <AccountWallet accounts={accounts} onOpen={setSelectedId} />
      </div>
      {account && (
        <ResponsiveModal
          open
          onOpenChange={(open) => {
            if (!open) setSelectedId(null)
          }}
          title={`${account.name} de ejemplo`}
          className="sm:max-w-md"
        >
          <dl className="sheet-group px-4 py-1">
            <ModalDataRow label="Banco" value={account.bankName} />
            <ModalDataRow label="Tarjeta" value={`•••• ${account.cardLast4}`} />
            {account.buckets?.map(({ kind, currency, available, limit }) => {
              const amount = formatMoney(available, currency as CurrencyCode)
              return (
                <ModalDataRow
                  key={kind}
                  label={bucketNames[kind]}
                  value={
                    limit
                      ? `${amount} de ${formatMoney(limit, currency as CurrencyCode)}`
                      : amount
                  }
                />
              )
            })}
          </dl>
        </ResponsiveModal>
      )}
    </section>
  )
}
