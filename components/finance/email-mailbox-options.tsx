import { useState } from "react"
import Link from "next/link"
import { Check, Plus } from "lucide-react"
import type { EmailSourceChange } from "@/arch/v1/domain/finance/email-connection.domain"
import { cn } from "@/lib/utils"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { ModalSection, modalActionRow } from "@/components/ui/responsive-modal"
import type {
  OutlookBankDTO,
  OutlookMailboxDTO,
  OutlookStatus,
} from "./outlook-bank-connection"

export type Instrument = { kind: "checking" | "credit_card"; last4: string }
export type Conflict = Instrument & {
  candidateIndex: number
  linkId: string
  fromMailboxId: string
  ambiguous: boolean
}

export function mailboxLabel(
  mailbox: OutlookMailboxDTO,
  status: OutlookStatus
) {
  const address = mailbox.emailAddress
  const repeated = status.mailboxes.some(
    (other) =>
      other.emailProvider !== mailbox.emailProvider &&
      other.emailAddress.toLowerCase() === address.toLowerCase()
  )
  if (!repeated) return address
  const provider = status.providers.find((p) => p.key === mailbox.emailProvider)
  return `${address} (${provider?.name ?? mailbox.emailProvider})`
}

export function ProviderSetupHelp() {
  return (
    <>
      Para conectar tu correo, pide a quien administra Luca Plan que configure
      el proveedor en{" "}
      <Link
        href="/settings#settings-integrations"
        className="font-semibold text-primary underline"
      >
        Ajustes → Integraciones
      </Link>
      .
    </>
  )
}

export function ProviderPicker({
  providers,
  selected,
  onSelect,
}: {
  providers: { key: string; name: string }[]
  selected: string
  onSelect: (value: string) => void
}) {
  return (
    <ModalSection
      title="Proveedor de correo"
      footer="Al continuar, elige la dirección que recibe los avisos del banco."
    >
      <OptionRows
        options={providers.map((p) => ({ value: p.key, label: p.name }))}
        selected={selected}
        onSelect={onSelect}
      />
    </ModalSection>
  )
}

// Opciones de una lista agrupada (banco, correo destino, proveedor): una fila por opción y la
// elegida con su check, como en Ajustes. Toque grande, sin desplegables.
export function OptionRows({
  options,
  selected,
  onSelect,
}: {
  options: {
    value: string
    label: string
    disabled?: boolean
    hint?: string
  }[]
  selected: string
  onSelect: (value: string) => void
}) {
  return options.map((option) => {
    const isSelected = selected === option.value && !option.disabled
    return (
      <button
        key={option.value}
        type="button"
        disabled={option.disabled}
        aria-pressed={isSelected}
        onClick={() => onSelect(option.value)}
        className={cn(
          "press flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-3 disabled:opacity-45",
          isSelected && "font-semibold"
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <span className="min-w-0">{option.label}</span>
          {option.hint && (
            <span className="text-caption text-muted-foreground sm:shrink-0">
              {option.hint}
            </span>
          )}
        </span>
        {isSelected && (
          <Check className="size-5 shrink-0 text-primary" aria-hidden />
        )}
      </button>
    )
  })
}

export type SourceActions = {
  status: OutlookStatus
  busy: boolean
  resumeLinkId?: string | null
  onMove: (change: EmailSourceChange) => Promise<string | null>
  onConnect: (provider: string, linkId: string) => void
}

function instrumentLabel({ kind, last4 }: Instrument) {
  return `${kind === "checking" ? "Cuenta" : "Tarjeta"} •••• ${last4}`
}

export function InstrumentList({ bank }: { bank: OutlookBankDTO }) {
  const cards = bank.cards?.filter((card) => card.last4) ?? []
  if (!cards.length) return null
  return (
    <p className="text-callout text-ink-2">
      {cards
        .map(({ digitsKind, last4 }) => `${digitsKind === "card" ? "Tarjeta" : "Cuenta"} •••• ${last4}`)
        .join(" · ")}
    </p>
  )
}

// El escaneo puede reconocer tanto la cuenta como sus tarjetas. El cambio se
// confirma una sola vez por vínculo y siempre incluye todos sus instrumentos.
export function ConflictRows({
  conflicts,
  destination,
  actions,
  checked = false,
}: {
  conflicts: Conflict[]
  destination: OutlookMailboxDTO
  actions: SourceActions
  checked?: boolean
}) {
  const links = [...new Set(conflicts.map((item) => item.linkId))]
  return links.map((id) => {
    const matches = conflicts.filter((item) => item.linkId === id)
    const from = actions.status.mailboxes.find(
      (m) => m.id === matches[0].fromMailboxId
    )
    const bank = from?.banks.find(
      (b) => b.id === id && b.bankId && !b.pendingSetup
    )
    const ambiguous = matches.some((item) => item.ambiguous)
    return (
      <div key={id} className="px-4 py-2.5 text-callout wrap-anywhere">
        <p className="font-semibold">
          {matches.map(instrumentLabel).join(" · ")}
        </p>
        <p className="text-ink-2">
          {from
            ? `Encontramos ${ambiguous ? "una posible coincidencia" : "esta conexión"} en ${mailboxLabel(from, actions.status)}.`
            : "Revisa tus correos conectados."}
        </p>
        {ambiguous ? (
          <p className="mt-1 text-warning">
            {checked
              ? "Aún no se puede distinguir la cuenta. Revisa el número o quita la cuenta."
              : "Para distinguir la cuenta, escribe el número completo y pulsa Comprobar cuenta."}
          </p>
        ) : (
          from &&
          bank && (
            <ChangeSource
              bank={bank}
              from={from}
              actions={actions}
              destination={destination}
            />
          )
        )}
      </div>
    )
  })
}

export function ChangeSource({
  bank,
  from,
  actions,
  destination,
}: {
  bank: OutlookBankDTO
  from: OutlookMailboxDTO
  actions: SourceActions
  destination?: OutlookMailboxDTO
}) {
  const { status, busy, onMove, onConnect, resumeLinkId } = actions
  const others = status.mailboxes.filter((m) => m.id !== from.id)
  const suggested = others.find((m) => m.id === bank.suggestedMailboxId)
  const providers = status.providers.filter((p) => p.configured)
  const [open, setOpen] = useState(resumeLinkId === bank.id)
  const [selected, setSelected] = useState<string | undefined>()
  const [error, setError] = useState<string | null>(null)
  const target = others.find(
    (m) => m.id === (destination?.id ?? selected) && m.status === "active"
  )
  const label = "Cambiar correo"

  async function confirm() {
    if (!target || busy) return
    setError(null)
    const message = await onMove({
      linkId: bank.id,
      fromMailboxId: from.id,
      toMailboxId: target.id,
    })
    if (message) setError(message)
    else setOpen(false)
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        setError(null)
        setSelected(suggested?.id)
        setOpen(next)
      }}
    >
      {suggested && !destination && (
        <p className="w-full px-3 pt-2 text-callout wrap-anywhere text-warning">
          También detectamos avisos en {mailboxLabel(suggested, status)}.
        </p>
      )}
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="link"
          disabled={busy}
          aria-label={`${label} de ${bank.bankName}`}
          className={cn(
            "h-auto min-h-11 max-w-full px-3 whitespace-normal",
            destination && "-mx-3"
          )}
        >
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cambiar correo de {bank.bankName}</AlertDialogTitle>
          <AlertDialogDescription>
            Ahora leemos los avisos en {mailboxLabel(from, status)}. Cambiar el
            correo aquí conserva tu historial y tus tarjetas. La dirección
            registrada en el banco seguirá igual.
            {destination &&
              " Se descartarán los cambios de esta configuración pendiente."}
          </AlertDialogDescription>
          <InstrumentList bank={bank} />
        </AlertDialogHeader>
        {destination ? (
          <p className="text-callout wrap-anywhere">
            {target ? "Nuevo correo" : "Reconecta este correo antes de usarlo"}{" "}
            <strong>{mailboxLabel(destination, status)}</strong>
          </p>
        ) : (
          <ModalSection
            title="¿Dónde llegan ahora los avisos?"
            footer={
              providers.length
                ? "Elige la dirección en Gmail u Outlook. Al volver, selecciónala y confirma el cambio."
                : undefined
            }
          >
            <OptionRows
              options={others.map((m) => ({
                value: m.id,
                label: mailboxLabel(m, status),
                disabled: busy || m.status !== "active",
                hint: m.status !== "active" ? "Sin conexión" : undefined,
              }))}
              selected={target?.id ?? ""}
              onSelect={(id) => {
                setSelected(id)
                setError(null)
              }}
            />
            {providers.map((provider) => (
              <button
                key={provider.key}
                type="button"
                className={cn(modalActionRow, "font-semibold text-primary")}
                disabled={busy}
                onClick={() => onConnect(provider.key, bank.id)}
              >
                <Plus aria-hidden /> Conectar {provider.name}
              </button>
            ))}
            {!providers.length && (
              <p className="px-4 py-3 text-callout text-ink-2">
                <ProviderSetupHelp />
              </p>
            )}
          </ModalSection>
        )}
        {error && (
          <p role="alert" className="text-callout text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
          <Button
            type="button"
            disabled={!target || busy}
            aria-busy={busy}
            onClick={confirm}
          >
            {busy ? "Procesando…" : "Confirmar cambio"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
