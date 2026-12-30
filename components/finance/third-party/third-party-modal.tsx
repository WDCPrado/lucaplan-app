"use client"

import { useEffect, useId, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowDownLeft, ArrowUpRight, ChevronRight } from "lucide-react"
import { ResponsiveModal, type ModalHero } from "@/components/ui/responsive-modal"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { APP_TZ, formatMoney, movementTitle } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import type {
  ThirdPartyAccountDTO,
  ThirdPartyEntryDTO,
  ThirdPartyFundDetailDTO,
  ThirdPartyFundDTO,
  ThirdPartyOverviewDTO,
} from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"
import { Chevron, InlineNotice, ProgressBar } from "../blocks"
import { CustodyBar } from "./custody-bar"
import { getFund } from "./http"
import { VoidEntryModal } from "./void-entry-modal"

const money = (amount: number, currency: string) => formatMoney(amount, currency as CurrencyCode)

const entryDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })

const recordedDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric", timeZone: APP_TZ })

const accountTitle = (account: ThirdPartyAccountDTO) =>
  [account.bankName, account.name].filter(Boolean).join(" · ")

const dataRow =
  "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-1.5 text-callout tabular-nums [&>dd]:ml-auto [&>dd]:font-semibold [&>dd]:whitespace-nowrap"

export function ThirdPartyButton({
  overview,
  onClick,
}: {
  overview: ThirdPartyOverviewDTO
  onClick: () => void
}) {
  const totals = new Map<string, number>()
  for (const a of overview.accounts) totals.set(a.currency, (totals.get(a.currency) ?? 0) + a.reserved)
  const pending = [...totals].filter(([, amount]) => amount > 0)
  if (!overview.accounts.some((a) => a.funds.some((f) => f.status !== "voided"))) return null
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className="group -mt-2 mb-2 flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 text-callout"
    >
      <span className="text-ink-2">Fondos de terceros</span>
      <span className="ml-auto inline-flex items-center gap-1.5">
        <span className="text-right font-semibold tabular-nums">
          {pending.length
            ? pending.map(([currency, amount]) => (
                <span key={currency} className="block whitespace-nowrap">{money(amount, currency)}</span>
              ))
            : "Todo devuelto"}
        </span>
        <ChevronRight aria-hidden className="size-4 text-ink-3 group-hover:text-primary" />
      </span>
    </button>
  )
}

export function ThirdPartyModal({
  open,
  onOpenChange,
  overview,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  overview: ThirdPartyOverviewDTO
}) {
  const selectId = useId()
  const [accountId, setAccountId] = useState<string | null>(null)
  const [fundId, setFundId] = useState<string | null>(null)
  const account = overview.accounts.find((a) => a.accountId === accountId) ?? overview.accounts[0]
  const fund = account?.funds.find((f) => f.id === fundId)
  if (!account) return null
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => {
        if (!next) setFundId(null)
        onOpenChange(next)
      }}
      title={fund ? fund.party : "Fondos de terceros"}
      hero={fund ? fundHero(fund) : accountHero(account)}
      cancel={fund ? { label: "Volver a los fondos", onClick: () => setFundId(null) } : undefined}
    >
      {fund ? (
        <FundHistory key={fund.id} fund={fund} />
      ) : (
        <div className="flex flex-col gap-6">
          {overview.accounts.length > 1 && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={selectId}>Cuenta</Label>
              <Select value={account.accountId} onValueChange={setAccountId}>
                <SelectTrigger id={selectId} className="h-11! w-full text-body">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {overview.accounts.map((a) => (
                    <SelectItem key={a.accountId} value={a.accountId}>{accountTitle(a)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <AccountBreakdown account={account} />
          <FundList funds={account.funds} onOpen={setFundId} />
        </div>
      )}
    </ResponsiveModal>
  )
}

function accountHero(account: ThirdPartyAccountDTO): ModalHero {
  return {
    label: "Caja propia",
    amount: money(account.ownCash, account.currency),
    tone: account.ownCash < 0 ? "alert" : "remaining",
    note: accountTitle(account),
    children: <CustodyBar account={account} />,
  }
}

const movedText = (fund: ThirdPartyFundDTO) => {
  const parts = [
    fund.returned > 0 && `devolviste ${money(fund.returned, fund.currency)}`,
    fund.spent > 0 && `pagaste ${money(fund.spent, fund.currency)} de sus gastos`,
  ].filter(Boolean)
  return `De ${money(fund.received, fund.currency)}, ${parts.join(" y ") || "todavía no sale nada"}`
}

function fundHero(fund: ThirdPartyFundDTO): ModalHero {
  return {
    label: fund.outstanding > 0 ? "Te queda por devolver" : fund.status === "voided" ? "Sin movimientos vigentes" : "Ya no debes nada",
    amount: money(fund.outstanding, fund.currency),
    tone: fund.outstanding > 0 ? "plain" : "remaining",
    note: fund.purpose,
    children: fund.received > 0 && (
      <>
        <ProgressBar value={fund.returned + fund.spent} max={fund.received} label={`Salió del fondo de ${fund.party}`} />
        <p className="mt-2 text-callout text-ink-2">{movedText(fund)}</p>
      </>
    ),
  }
}

function AccountBreakdown({ account }: { account: ThirdPartyAccountDTO }) {
  const { currency } = account
  return (
    <div className="flex flex-col gap-3">
      <dl>
        <div className={dataRow}>
          <dt className="text-ink-2">Saldo en el banco</dt>
          <dd>{money(account.bankBalance, currency)}</dd>
        </div>
        {account.unreflected > 0 && (
          <div className={dataRow}>
            <dt className="text-ink-2">Abonos que aún no están en ese saldo</dt>
            <dd>+{money(account.unreflected, currency)}</dd>
          </div>
        )}
        <div className={dataRow}>
          <dt className="text-ink-2">Reservado para terceros</dt>
          <dd>{money(-account.reserved || 0, currency)}</dd>
        </div>
        <div className={cn(dataRow, "mt-1 border-t border-border pt-2.5 text-body")}>
          <dt className="font-semibold">Caja propia</dt>
          <dd className={cn(account.ownCash < 0 && "text-destructive")}>{money(account.ownCash, currency)}</dd>
        </div>
        <div className={dataRow}>
          <dt className="text-ink-2">Línea de crédito en uso, aparte</dt>
          <dd>{money(account.overdraftUsed, currency)}</dd>
        </div>
      </dl>
      {account.shortfall > 0 && (
        <InlineNotice
          tone="alert"
          wrap
          label={`Hoy no alcanza para devolver todo: faltan ${money(account.shortfall, currency)} en la cuenta.`}
        />
      )}
      {account.disconnected && (
        <InlineNotice wrap label="La cuenta está desconectada. El saldo puede ser antiguo y no cuenta en tu saldo neto." />
      )}
    </div>
  )
}

function FundList({ funds, onOpen }: { funds: ThirdPartyFundDTO[]; onOpen: (id: string) => void }) {
  const pending = funds.filter((f) => f.outstanding > 0)
  const closed = funds.filter((f) => f.outstanding <= 0)
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-title font-semibold">Por devolver</h3>
      {pending.length ? (
        <ul className="-mx-3">
          {pending.map((f) => <FundRow key={f.id} fund={f} onOpen={onOpen} />)}
        </ul>
      ) : (
        <p className="py-2 text-callout text-ink-2">No tienes plata de terceros por devolver en esta cuenta.</p>
      )}
      {closed.length > 0 && (
        <details className="group mt-2">
          <summary className="press -mx-3 flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 hover:bg-secondary [&::-webkit-details-marker]:hidden">
            <h3 className="flex flex-1 items-center gap-2 font-semibold">
              Cerrados
              <span className="text-caption text-ink-3">{closed.length}</span>
            </h3>
            <Chevron className="group-open:rotate-180" />
          </summary>
          <ul className="-mx-3">
            {closed.map((f) => <FundRow key={f.id} fund={f} onOpen={onOpen} />)}
          </ul>
        </details>
      )}
    </section>
  )
}

const STATUS: Record<ThirdPartyFundDTO["status"], string> = {
  pending: "Aún no sale nada",
  partial: "Salió una parte",
  returned: "Cerrado",
  voided: "Anulado",
}

function FundRow({ fund, onOpen }: { fund: ThirdPartyFundDTO; onOpen: (id: string) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(fund.id)}
        className="press grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-3 gap-y-1 px-3 py-3 text-left hover:bg-secondary"
      >
        <span className="min-w-0 truncate text-body font-semibold">{fund.party}</span>
        <span className="text-right font-semibold whitespace-nowrap tabular-nums">
          {money(fund.outstanding > 0 ? fund.outstanding : fund.received, fund.currency)}
        </span>
        <ChevronRight aria-hidden className="row-span-2 size-4 text-ink-3" />
        <span className="min-w-0 text-caption text-ink-2 wrap-anywhere">{fund.purpose}</span>
        <span className="text-right text-caption whitespace-nowrap text-ink-3">{STATUS[fund.status]}</span>
        {fund.status === "partial" && (
          <span className="col-span-2 mt-1 flex flex-col gap-1.5">
            <ProgressBar value={fund.returned + fund.spent} max={fund.received} label={`Salió del fondo de ${fund.party}`} decorative />
            <span className="text-caption text-ink-2">{movedText(fund)}</span>
          </span>
        )}
      </button>
    </li>
  )
}

function FundHistory({ fund }: { fund: ThirdPartyFundDTO }) {
  const router = useRouter()
  const [detail, setDetail] = useState<ThirdPartyFundDetailDTO | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [removing, setRemoving] = useState<ThirdPartyEntryDTO | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    getFund(fund.id, controller.signal)
      .then((d) => {
        setError(null)
        setDetail(d)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "No se pudo cargar el historial.")
      })
    return () => controller.abort()
  }, [fund.id, version])

  return (
    <section className="flex min-h-56 flex-col gap-1">
      <h3 className="text-title font-semibold">Historial</h3>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 rounded-md bg-destructive-soft pl-3 text-callout text-destructive">
          <span className="min-w-0 flex-1 py-2">{error}</span>
          <button type="button" onClick={() => setVersion((v) => v + 1)} className="press min-h-11 rounded-md px-3 font-semibold">
            Reintentar
          </button>
        </div>
      ) : !detail ? (
        <p className="py-6 text-callout text-ink-2">Cargando historial…</p>
      ) : (
        <ol className="flex flex-col">
          {detail.entries.map((entry) => (
            <HistoryEntry key={entry.id} entry={entry} currency={detail.currency} onRemove={() => setRemoving(entry)} />
          ))}
        </ol>
      )}
      <VoidEntryModal
        entry={removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        onVoided={() => {
          setVersion((v) => v + 1)
          router.refresh()
        }}
      />
    </section>
  )
}

const ENTRY: Record<ThirdPartyEntryDTO["kind"], string> = {
  received: "Recibido",
  returned: "Devuelto",
  spent: "Gasto pagado",
}

function HistoryEntry({
  entry,
  currency,
  onRemove,
}: {
  entry: ThirdPartyEntryDTO
  currency: string
  onRemove: () => void
}) {
  const received = entry.kind === "received"
  const Icon = received ? ArrowDownLeft : ArrowUpRight
  const voided = entry.voidedAt !== null
  return (
    <li className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] gap-x-3 border-b border-border py-3 last:border-b-0">
      <span className={cn("grid size-9 place-items-center rounded-sm bg-secondary text-ink-2", voided && "opacity-50")}>
        <Icon aria-hidden className="size-4.5" />
      </span>
      <div className="min-w-0">
        <p className="font-semibold">{ENTRY[entry.kind]}{voided && " · quitado"}</p>
        <p className="text-callout text-ink-2 wrap-anywhere">
          {entryDate(entry.date)} · {movementTitle(entry.description)}
        </p>
        <p className="text-caption text-ink-2 wrap-anywhere">Respaldo: {entry.evidence}</p>
        {entry.pendingStatement && (
          <p className="text-caption text-warning">Por confirmar con la cartola</p>
        )}
        {voided && (
          <p className="text-caption text-ink-2 wrap-anywhere">
            Quitado el {recordedDate(entry.voidedAt!)}: {entry.voidReason}
          </p>
        )}
        <p className="text-caption text-ink-3">
          Registrado el {recordedDate(entry.registeredAt)} {entry.channel === "app" ? "en la app" : "con el asistente"}
        </p>
      </div>
      <div className="flex flex-col items-end">
        <span className={cn("font-semibold whitespace-nowrap tabular-nums", voided && "text-ink-3 line-through")}>
          {received ? "+" : "−"}
          {money(entry.amount, currency)}
        </span>
        {!voided && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Quitar ${ENTRY[entry.kind].toLowerCase()} de ${money(entry.amount, currency)} del ${entryDate(entry.date)}`}
            className="press -mr-2 min-h-11 rounded-md px-2 text-callout font-semibold text-primary hover:bg-primary-soft"
          >
            Quitar
          </button>
        )}
      </div>
    </li>
  )
}
