import type { ComponentProps, CSSProperties, KeyboardEvent } from "react"
import type { AccountDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import { formatMoney } from "@/lib/finance-format"
import { cardBackground } from "@/lib/bank-cards"
import { LOGO_PATH } from "@/lib/logo"
import { cn } from "@/lib/utils"
import { Segmented } from "./segmented"
import { SyncStatusLine } from "./sync-status-line"

function CapacityBar({ usedPct }: { usedPct: number }) {
  const pct = Math.min(100, Math.max(0, usedPct))
  const color =
    pct < 25
      ? "bg-card-art-ok"
      : pct < 50
        ? "bg-card-art-info"
        : pct < 75
          ? "bg-card-art-warn"
          : "bg-card-art-danger"
  return (
    <div className="mx-0.5 mt-2 h-1.5 -skew-x-[14deg] overflow-hidden bg-white/25">
      <div
        className={cn(
          "h-full transition-[width] duration-500 motion-reduce:transition-none",
          color
        )}
        style={{ width: `${100 - pct}%` }}
      />
    </div>
  )
}

const TYPE_LABEL: Record<string, string> = {
  checking: "Débito",
  savings: "Ahorro",
  credit_card: "Crédito",
  credit_line: "Línea",
  wallet: "Billetera",
  investment: "Inversión",
}

export function accountTypeLabel(type: string) {
  return TYPE_LABEL[type] ?? type
}

export function accountCardBackground(account: AccountDTO): CSSProperties {
  if (!account.color) {
    return { background: cardBackground(account.bankName, account.accountType) }
  }
  const hex = account.color.slice(1)
  const dark = /^[a-f0-9]{6}$/i.test(hex) && [0, 2, 4].every(i => parseInt(hex.slice(i, i + 2), 16) < 106)
  return {
    backgroundColor: account.color,
    backgroundImage: dark
      ? "linear-gradient(120deg, #08132a00, #08132a44)"
      : "linear-gradient(120deg, #08132a99, #08132acc)",
  }
}

export function CardLogo({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 32 32"
      fill="currentColor"
      className={cn("pointer-events-none absolute text-white/10", className)}
    >
      <path d={LOGO_PATH} />
    </svg>
  )
}

export function CardFace({
  bankName,
  accountType,
  last4,
  digitsKind = "card",
  style,
  className,
  children,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  bankName: string
  accountType: string
  last4?: string | null
  digitsKind?: "card" | "account"
}) {
  const digits = last4?.slice(-4)
  return (
    <div
      {...props}
      className={cn(
        "account-card relative flex w-full min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-xl px-5 py-3 text-left text-white",
        className
      )}
      style={style ?? { background: cardBackground(bankName, accountType) }}
    >
      <CardLogo className={children ? "-right-4 -bottom-6 size-40" : "-right-2 -bottom-8 size-24"} />
      <div className="relative flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-body font-semibold [text-shadow:0_1px_3px_rgb(0_0_0/0.45)]">
          {bankName}
        </span>
        <span className="shrink-0 text-caption font-semibold whitespace-nowrap">
          {accountTypeLabel(accountType)}
          {digits && (
            <>
              <span aria-hidden className="ml-1.5 tracking-wide">
                {digitsKind === "account" && "cta. "}••••
              </span>
              <span className="sr-only">
                {digitsKind === "account" ? " cuenta terminada en" : " tarjeta terminada en"}
              </span>{" "}
              <span className="tabular">{digits}</span>
            </>
          )}
        </span>
      </div>
      {children}
    </div>
  )
}

export type BalanceView = "bank" | "available"

export function BalanceViewSwitch({
  value,
  onChange,
}: {
  value: BalanceView
  onChange: (value: BalanceView) => void
}) {
  return (
    <Segmented
      label="Qué saldo mostrar"
      value={value}
      onChange={onChange}
      options={[
        { value: "bank", label: "En el banco" },
        { value: "available", label: "Disponible" },
      ]}
      className="w-full"
    />
  )
}

export function AccountCard({
  account,
  view = "bank",
  onClick,
  actionLabel,
}: {
  account: AccountDTO
  view?: BalanceView
  onClick?: () => void
  actionLabel?: string
}) {
  const connected = account.provider !== "manual"
  const buckets = account.buckets ?? []
  const cash = buckets.find((b) => b.kind === "cash")
  const { thirdParty } = account
  const available = !!thirdParty && view === "available"
  const balance = thirdParty
    ? (available ? thirdParty.ownCash : thirdParty.inBank) - thirdParty.hiddenOverdraft
    : cash?.available ?? account.balance
  const currency = (cash?.currency ?? account.currency) as CurrencyCode
  const overdraft = buckets.find((b) => b.kind === "overdraft")
  const overdraftAmount = (amount: number) => formatMoney(amount, overdraft!.currency as CurrencyCode)
  const nat = buckets.find((b) => b.kind === "credit_national")
  const intl = buckets.find((b) => b.kind === "credit_international")
  const isCredit = account.accountType === "credit_card"
  const primary = nat ?? intl
  const chip = nat && intl ? intl : null
  const usedPct =
    primary && primary.limit > 0 ? (primary.used / primary.limit) * 100 : 0
  const interactive = onClick
    ? {
        role: "button" as const,
        tabIndex: 0,
        "aria-label": actionLabel,
        onClick,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            onClick()
          }
        },
      }
    : {}
  return (
    <CardFace
      {...interactive}
      bankName={account.bankName || account.name}
      accountType={account.accountType}
      last4={account.cardLast4}
      digitsKind={account.digitsKind}
      className={cn(
        "min-h-44 py-5",
        onClick &&
          "cursor-pointer transition-transform duration-150 ease-out motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.98] motion-reduce:transition-none"
      )}
      style={accountCardBackground(account)}
    >
      {isCredit && primary ? (
        <div className="relative">
          <div className="text-caption text-white">Cupo disponible</div>
          <div className="text-title font-semibold [text-shadow:0_1px_3px_rgb(0_0_0/0.45)]">
            {formatMoney(primary.available, primary.currency as CurrencyCode)}
          </div>
          {chip && (
            <span className="tabular mt-1.5 inline-block rounded-lg bg-white/15 px-2 py-0.5 text-caption">
              {formatMoney(chip.available, chip.currency as CurrencyCode)}
            </span>
          )}
          {primary.limit > 0 && (
            <>
              <CapacityBar usedPct={usedPct} />
              <div className="tabular mt-1 text-caption text-white">
                Usado{" "}
                {formatMoney(
                      primary.used,
                      primary.currency as CurrencyCode
                    )}{" "}
                de{" "}
                {formatMoney(
                      primary.limit,
                      primary.currency as CurrencyCode
                    )}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="relative">
          <div className="text-caption text-white">{available ? "Disponible" : thirdParty ? "En el banco" : "Saldo"}</div>
          <div
            className={cn(
              "text-title font-semibold [text-shadow:0_1px_3px_rgb(0_0_0/0.45)]",
              balance < 0 && "text-card-art-danger"
            )}
          >
            {formatMoney(balance, currency)}
          </div>
          {!!thirdParty?.reserved && (
            <div className="tabular mt-1 text-caption text-white">
              {available ? "Sin contar" : "Debes"}{" "}
              <span className="whitespace-nowrap">{formatMoney(thirdParty.reserved, currency)}</span>{" "}
              {available ? "de terceros" : "a terceros"}
            </div>
          )}
          {overdraft && overdraft.limit > 0 && (
            <>
              <CapacityBar usedPct={(overdraft.used / overdraft.limit) * 100} />
              <div className="tabular mt-1 text-caption text-white">
                {overdraft.used > 0 ? (
                  <>
                    Sobregiro usado{" "}
                    {overdraftAmount(overdraft.used)} de{" "}
                    {overdraftAmount(overdraft.limit)}
                  </>
                ) : (
                  <>
                    Sobregiro {overdraftAmount(overdraft.limit)}{" "}
                    disponible
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {!account.cardLast4 && account.bankName && account.name !== account.bankName && (
        <span className="relative truncate text-caption text-white">{account.name}</span>
      )}
      {connected && account.connectionMethod !== "email" && account.lastSyncedAt && (
        <SyncStatusLine lastSyncedAt={account.lastSyncedAt} />
      )}
    </CardFace>
  )
}
