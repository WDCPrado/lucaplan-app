"use client"

import { useEffect, useId, useState } from "react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Check, ChevronRight, Loader, ScanText } from "lucide-react"
import type {
  ReadingReason,
  ReadingStatus,
} from "@/arch/v1/domain/finance/mailbox-reading"
import {
  readingChange,
  readingConfiguration,
  issueLabel,
  type ReadingChange,
  type ReadingConfiguration,
} from "@/lib/mailbox-reading-schemas"
import { APP_TZ, formatMoney, todayKey } from "@/lib/finance-format"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  ModalActions,
  ModalSection,
  ResponsiveModal,
} from "@/components/ui/responsive-modal"
import { FinanceField, financeResponseError } from "./finance-form-field"
import {
  ReadingHistorySection,
  formatHistoryDate,
} from "./mailbox-reading-history"
import { mailboxLabel } from "./email-mailbox-options"
import { MailboxNoticeReview, type NoticeDraft } from "./mailbox-notice-review"
import type {
  OutlookMailboxDTO,
  OutlookStatus,
} from "./outlook-bank-connection"

const receiptTime = new Intl.DateTimeFormat("es-CL", {
  timeZone: APP_TZ,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})

const reasons: Record<ReadingReason, string> = {
  credit: "Aviso de abono por confirmar",
  order: "Orden de transferencia, falta confirmar el abono",
  conflict: "Lectura anterior con diferencias · vuelve a revisar",
  unavailable: "Luna no pudo leer el aviso",
  incomplete: "Lectura anterior incompleta · vuelve a revisar",
  unmatched: "La cuenta del aviso no coincide con una cuenta vinculada",
}

async function changeReading(change: ReadingChange) {
  const response = await fetch("/api/email-connection/reading", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(readingChange.parse(change)),
  })
  if (!response.ok)
    throw new Error(
      await financeResponseError(
        response,
        response.status === 403
          ? "No tienes permiso para cambiar la lectura de este correo."
          : "No se pudo guardar. Vuelve a intentarlo."
      )
    )
}

export function MailboxReading({
  status,
  stale = false,
  onReload,
  disabled,
}: {
  status: OutlookStatus
  stale?: boolean
  onReload: () => Promise<void>
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const [refreshRequired, setRefreshRequired] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [selected, setSelected] = useState("")
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<NoticeDraft | null>(null)
  const editing = draft?.id ?? null
  const mailboxes = status.mailboxes.filter((mailbox) => mailbox.reading)
  const mailbox =
    draft?.mailbox ??
    mailboxes.find((item) => item.id === selected) ??
    mailboxes[0]
  const selectId = useId()
  async function refreshBeforeOpening() {
    setRefreshing(true)
    try {
      await onReload()
      setRefreshRequired(false)
      setRefreshError(null)
    } catch (cause) {
      setRefreshError(
        cause instanceof Error
          ? cause.message
          : "No se pudieron actualizar los avisos. Vuelve a intentarlo."
      )
    } finally {
      setRefreshing(false)
    }
  }
  if (!mailbox) return null
  const pending = mailboxes.reduce(
    (total, item) => total + (item.reading?.pendingCount ?? 0),
    0
  )
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true)
          setRefreshRequired(stale)
          if (stale) void refreshBeforeOpening()
        }}
        className="press flex min-h-11 w-full items-center gap-3 py-2 text-left hover:bg-secondary disabled:opacity-45"
      >
        <ScanText aria-hidden className="size-5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block text-callout font-semibold text-primary">
            Lectura de avisos
          </span>
          <span className="block text-caption text-ink-2">
            {pending
              ? `${pending} por revisar · configurar por correo`
              : "Reglas, Luna y transferencias por correo"}
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
      </button>
      <ResponsiveModal
        title="Lectura de avisos"
        layout="dialog"
        dismissOnInteractOutside={false}
        open={open}
        onOpenChange={setOpen}
        dismissible={!saving && !editing && !refreshing}
      >
        {open && refreshRequired && (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="text-callout text-destructive">
              {refreshError ??
                "Hay cambios guardados. Debemos actualizar los avisos y permisos antes de continuar."}
            </p>
            <Button
              type="button"
              variant="secondary"
              disabled={refreshing}
              onClick={() => void refreshBeforeOpening()}
            >
              {refreshing
                ? "Actualizando avisos…"
                : "Actualizar avisos y permisos"}
            </Button>
          </div>
        )}
        {open && !refreshRequired && (
          <div className="flex min-w-0 flex-col gap-5">
            {mailboxes.length > 1 ? (
              <FinanceField id={selectId} label="Correo">
                <Select
                  value={mailbox.id}
                  onValueChange={setSelected}
                  disabled={saving || !!editing || stale}
                >
                  <SelectTrigger
                    id={selectId}
                    className="min-h-11 w-full text-left whitespace-normal [&_[data-slot=select-value]]:break-all"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {mailboxes.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {mailboxLabel(item, status)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FinanceField>
            ) : (
              <p className="text-callout wrap-anywhere text-ink-2">
                {mailboxLabel(mailbox, status)}
              </p>
            )}
            <ReadingForm
              key={`${mailbox.id}-${mailbox.reading!.permissionVersion}`}
              mailbox={mailbox}
              reading={mailbox.reading!}
              stale={stale}
              onReload={onReload}
              onSaving={setSaving}
              editing={editing}
              onEditing={setDraft}
            />
          </div>
        )}
      </ResponsiveModal>
    </>
  )
}

function ReadingForm({
  mailbox,
  reading,
  stale,
  onReload,
  onSaving,
  editing,
  onEditing,
}: {
  mailbox: OutlookMailboxDTO
  reading: ReadingStatus
  stale: boolean
  onReload: () => Promise<void>
  onSaving: (saving: boolean) => void
  editing: string | null
  onEditing: (draft: NoticeDraft | null) => void
}) {
  const formId = useId()
  const [dismissId, setDismissId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [noticeBusy, setNoticeBusy] = useState(false)
  const [needsReload, setNeedsReload] = useState(false)
  const {
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { isDirty, isSubmitting },
  } = useForm<ReadingConfiguration>({
    resolver: zodResolver(readingConfiguration),
    defaultValues: {
      mailboxId: mailbox.id,
      mode: reading.mode,
      externalTransfers: reading.externalTransfers,
      lunaContext: reading.lunaContext ?? false,
    },
  })
  useEffect(() => {
    onSaving(
      isSubmitting || isDirty || dismissId !== null || historyBusy || noticeBusy
    )
  }, [isSubmitting, isDirty, dismissId, historyBusy, noticeBusy, onSaving])
  const busy = isSubmitting || dismissId !== null || historyBusy || noticeBusy
  const settingsBusy = busy || !!editing || needsReload || stale
  const canEnable =
    mailbox.status !== "reauth_required" &&
    mailbox.banks.some((bank) => !!bank.bankId && !bank.pendingSetup)
  const [selectedMode, selectedTransfers, selectedContext] = useWatch({
    control,
    name: ["mode", "externalTransfers", "lunaContext"],
  })
  const pending = reading.pending
  const submit = handleSubmit(async (values) => {
    setError(null)
    setSaved(false)
    onSaving(true)
    try {
      const change: ReadingConfiguration = { mailboxId: mailbox.id }
      if (values.mode !== reading.mode) change.mode = values.mode
      if (values.externalTransfers !== reading.externalTransfers)
        change.externalTransfers = values.externalTransfers
      if (values.lunaContext !== (reading.lunaContext ?? false))
        change.lunaContext = values.lunaContext
      await changeReading(change)
      reset(values)
      setSaved(true)
      setNeedsReload(true)
      await onReload()
      setNeedsReload(false)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudo guardar. Vuelve a intentarlo."
      )
    } finally {
      onSaving(false)
    }
  })
  async function dismiss(id: string) {
    setDismissId(id)
    setError(null)
    onSaving(true)
    try {
      await changeReading({
        mailboxId: mailbox.id,
        dismissId: id,
        revision: pending.find((notice) => notice.id === id)?.revision ?? 0,
        permissionVersion: reading.permissionVersion,
      })
      setNeedsReload(true)
      await onReload()
      setNeedsReload(false)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudo marcar el aviso. Vuelve a intentarlo."
      )
    } finally {
      setDismissId(null)
      onSaving(false)
    }
  }
  return (
    <>
      {error && (
        <p role="alert" className="text-callout text-destructive">
          {error}
        </p>
      )}
      {needsReload && (
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={async () => {
            setError(null)
            onSaving(true)
            try {
              await onReload()
              setNeedsReload(false)
            } catch (cause) {
              setError(
                cause instanceof Error
                  ? cause.message
                  : "No se pudieron actualizar los avisos."
              )
            } finally {
              onSaving(false)
            }
          }}
        >
          Actualizar avisos y permisos
        </Button>
      )}
      {!canEnable && (
        <p className="text-callout text-warning">
          {mailbox.status === "reauth_required"
            ? "Renueva el acceso en Correos y permisos para volver a leer avisos."
            : "Vincula un banco a este correo para activar la lectura."}
        </p>
      )}
      <form
        id={formId}
        onSubmit={submit}
        className="flex min-w-0 flex-col gap-5"
      >
        <ModalSection
          title="Cómo leer los avisos"
          footer="Con ambas opciones, Luna revisa cada aviso. Si hay diferencias, queda por revisar."
        >
          <Controller
            control={control}
            name="mode"
            render={({ field }) => {
              const rules = field.value !== "luna"
              const luna = field.value !== "rules"
              return (
                <>
                  <ReadingChoice
                    id={`${formId}-rules`}
                    checked={rules}
                    disabled={
                      settingsBusy ||
                      (rules && (!luna || !canEnable || !reading.lunaAvailable))
                    }
                    onChange={() =>
                      field.onChange(rules ? "luna" : luna ? "both" : "rules")
                    }
                    label="Reglas del banco"
                    hint="Reconoce los formatos de tus bancos conectados."
                  />
                  <ReadingChoice
                    id={`${formId}-luna`}
                    checked={luna}
                    disabled={
                      settingsBusy ||
                      (luna && !rules) ||
                      ((!canEnable || !reading.lunaAvailable) && !luna)
                    }
                    onChange={() => {
                      field.onChange(luna ? "rules" : rules ? "both" : "luna")
                      if (luna)
                        setValue("lunaContext", false, { shouldDirty: true })
                    }}
                    label="Luna · GPT-6"
                    hint="Envía a OpenAI palabras y etiquetas de los nuevos avisos, sin nombres ni números de cuenta. Usa créditos."
                  />
                </>
              )
            }}
          />
          {selectedMode !== "rules" && (
            <Controller
              control={control}
              name="lunaContext"
              render={({ field }) => (
                <ReadingChoice
                  id={`${formId}-context`}
                  checked={field.value ?? false}
                  disabled={
                    settingsBusy ||
                    ((!canEnable || !reading.lunaAvailable) && !field.value)
                  }
                  onChange={() => field.onChange(!field.value)}
                  label="Compartir la frase de la operación · opcional"
                  hint="Permite enviar a OpenAI solo esa frase con datos personales ocultos. El correo completo queda fuera."
                />
              )}
            />
          )}
        </ModalSection>
        {!reading.lunaAvailable && (
          <p className="text-callout text-warning">
            Para usar Luna, pide a quien administra Luca Plan que configure la
            clave de OpenAI.
            {reading.mode !== "rules"
              ? " Puedes desactivarla eligiendo Reglas y quitando Luna."
              : ""}
          </p>
        )}
        <ModalSection
          title="Transferencias a tus cuentas"
          footer="Usa el permiso de lectura actual. Puedes desactivarlo cuando quieras."
        >
          <Controller
            control={control}
            name="externalTransfers"
            render={({ field }) => (
              <ReadingChoice
                id={`${formId}-transfers`}
                checked={field.value ?? false}
                disabled={settingsBusy || (!canEnable && !field.value)}
                onChange={() => field.onChange(!field.value)}
                label="Leer avisos de otros bancos"
                hint={`Solo transferencias nuevas hacia tus cuentas. Emisores admitidos${reading.issuers.length ? ` · ${reading.issuers.join(", ")}` : ""}.`}
              />
            )}
          />
        </ModalSection>
        {reading.mode !== "luna" && selectedMode === "luna" && (
          <p className="text-callout text-ink-2">
            Al guardar, las reglas dejan de leer los nuevos avisos de este
            correo. Los leerá Luna.
          </p>
        )}
        {reading.mode !== "rules" && selectedMode === "rules" && (
          <p className="text-callout text-ink-2">
            Al guardar, Luna deja de recibir avisos nuevos de este correo.
            Seguirán las reglas del banco.
          </p>
        )}
        {reading.externalTransfers && !selectedTransfers && (
          <p className="text-callout text-ink-2">
            Al guardar, dejaremos de leer transferencias de otros bancos. Los
            avisos ya guardados seguirán disponibles para revisar.
          </p>
        )}
        {!reading.externalTransfers && selectedTransfers && (
          <p className="text-callout text-ink-2">
            Los asistentes con permiso para consultar avisos también podrán
            consultar estos abonos.
          </p>
        )}
        {(reading.mode === "rules" && selectedMode !== "rules") ||
        (!reading.externalTransfers && selectedTransfers) ||
        (!reading.lunaContext && selectedContext) ? (
          <p className="text-callout text-ink-2">
            Al guardar, autorizas las opciones elegidas para este correo según
            la{" "}
            <a
              href="/privacidad"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-2"
            >
              Política de Privacidad
            </a>
            .
          </p>
        ) : (
          <p className="text-caption text-ink-3">
            La categorización de gastos se configura por separado.
          </p>
        )}
      </form>
      {canEnable &&
        reading.externalTransfers &&
        mailbox.status === "active" && (
          <ReadingHistorySection
            key={`${reading.permissionVersion}-${reading.lunaAvailable}`}
            mailboxId={mailbox.id}
            reading={reading}
            disabled={settingsBusy || isDirty}
            onReload={onReload}
            onBusy={(value) => {
              setHistoryBusy(value)
              onSaving(value)
            }}
          />
        )}
      <ModalSection
        title={`Por revisar (${reading.pendingCount})`}
        footer="Marcar revisado solo oculta el aviso. No concilia, no cambia tus saldos ni crea movimientos."
      >
        {isDirty && (
          <p className="px-4 py-3 text-callout text-ink-2">
            Guarda o deshaz los cambios de lectura antes de revisar un aviso.
          </p>
        )}
        {reading.pending.length === 0 ? (
          <p className="px-4 py-3 text-callout text-ink-2">
            No hay avisos por revisar.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {pending.map((notice) => {
              const received = new Date(notice.receivedAt)
              const timestamp = receiptTime.format(received)
              const label = `${notice.senderBank}, ${timestamp}`
              const visibleIssues =
                notice.corrected ||
                notice.reason === "credit" ||
                notice.reason === "order"
                  ? []
                  : (notice.issues ?? [])
              return (
                <li
                  key={notice.id}
                  className="flex min-w-0 flex-col gap-1 px-4 py-3 sm:first:scroll-mt-5"
                >
                  <p className="text-body font-semibold wrap-anywhere">
                    {notice.senderBank}
                    {notice.targetBank ? ` → ${notice.targetBank}` : ""}
                  </p>
                  {notice.corrected ? (
                    <p role="status" className="text-callout text-success">
                      Datos corregidos
                      {notice.reason === "order" && " · Orden sin confirmar"}
                      {notice.reason === "credit" && " · Abono por confirmar"}
                    </p>
                  ) : visibleIssues.length ? (
                    <div className="space-y-1">
                      <p className="text-caption text-ink-3">
                        Advertencia de la lectura anterior
                      </p>
                      <ul className="space-y-1 text-callout text-ink-2">
                        {visibleIssues.map((issue) => (
                          <li key={issue}>{issueLabel(issue)}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="text-callout text-ink-2">
                      {reasons[notice.reason]}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-ink-2">
                    <time dateTime={notice.receivedAt} className="tabular-nums">
                      Recibido el {timestamp}
                    </time>
                    {notice.date && notice.date !== todayKey(received) && (
                      <span>
                        Operación del {formatHistoryDate(notice.date)}
                      </span>
                    )}
                    {notice.amount !== null && (
                      <span className="whitespace-nowrap tabular-nums">
                        {notice.currency === "CLP" || notice.currency === "USD"
                          ? formatMoney(Number(notice.amount), notice.currency)
                          : `${notice.amount}${notice.currency ? ` ${notice.currency}` : ""}`}
                      </span>
                    )}
                    {notice.last4 && <span>Cuenta •••• {notice.last4}</span>}
                  </div>
                  <MailboxNoticeReview
                    key={`${notice.id}-${notice.revision ?? 0}-${reading.permissionVersion}`}
                    notice={notice}
                    mailbox={mailbox}
                    reading={reading}
                    label={label}
                    visibleIssues={visibleIssues}
                    disabled={
                      busy ||
                      isDirty ||
                      needsReload ||
                      stale ||
                      !canEnable ||
                      (!!editing && editing !== notice.id)
                    }
                    onEditing={onEditing}
                    onReload={onReload}
                    onBusy={(value) => {
                      setNoticeBusy(value)
                      onSaving(value)
                    }}
                  />
                  <Button
                    type="button"
                    variant="link"
                    aria-label={`Marcar revisado · ${label}`}
                    disabled={settingsBusy}
                    onClick={() => void dismiss(notice.id)}
                    className="min-h-11 self-start px-0"
                  >
                    {dismissId === notice.id && (
                      <Loader
                        aria-hidden
                        className="size-4 animate-spin motion-reduce:animate-none"
                      />
                    )}
                    {dismissId === notice.id ? "Marcando…" : "Marcar revisado"}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        {reading.pendingCount > pending.length && (
          <p className="px-4 pb-3 text-caption text-ink-2">
            Mostrando {pending.length} de {reading.pendingCount}. Al revisar un
            aviso, aparecerá el siguiente.
          </p>
        )}
      </ModalSection>
      {(isDirty || saved) && (
        <p role="status" className="text-callout text-ink-2">
          {isDirty
            ? "Cambios de lectura sin guardar"
            : "Cambios de lectura guardados"}
        </p>
      )}
      {isDirty && (
        <ModalActions
          cancel={{
            label: "Deshacer",
            disabled: settingsBusy,
            onClick: () => {
              reset({
                mailboxId: mailbox.id,
                mode: reading.mode,
                externalTransfers: reading.externalTransfers,
                lunaContext: reading.lunaContext ?? false,
              })
              setSaved(false)
              setError(null)
            },
          }}
          primary={{
            label: isSubmitting ? "Guardando…" : "Guardar cambios",
            form: formId,
            busy: isSubmitting,
            disabled: settingsBusy,
          }}
        />
      )}
    </>
  )
}

function ReadingChoice({
  id,
  checked,
  disabled,
  onChange,
  label,
  hint,
}: {
  id: string
  checked: boolean
  disabled: boolean
  onChange: () => void
  label: string
  hint: string
}) {
  return (
    <button
      id={id}
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-labelledby={`${id}-label`}
      aria-describedby={`${id}-hint`}
      disabled={disabled}
      onClick={onChange}
      className="press flex min-h-11 w-full min-w-0 items-start gap-3 px-4 py-3 text-left hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:[&>span:first-child]:opacity-60"
    >
      <span
        aria-hidden
        className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm border ${checked ? "border-primary bg-primary text-primary-foreground" : "border-ink-3 bg-card"}`}
      >
        {checked && <Check className="size-4" />}
      </span>
      <span className="min-w-0">
        <span id={`${id}-label`} className="block text-body font-semibold">
          {label}
        </span>
        <span id={`${id}-hint`} className="mt-1 block text-callout text-ink-2">
          {hint}
        </span>
      </span>
    </button>
  )
}
