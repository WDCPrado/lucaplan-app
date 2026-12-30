"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader } from "lucide-react"
import { toast } from "sonner"
import type {
  ReadingStatus,
  ReadingSummary,
} from "@/arch/v1/domain/finance/mailbox-reading"
import type { NoticeReviewDetails } from "@/arch/v1/domain/finance/notice-review"
import {
  issueLabel,
  noticeCorrection,
  noticeReview,
  type NoticeCorrection,
  type NoticeReview,
} from "@/lib/mailbox-reading-schemas"
import { formatMoney, todayKey } from "@/lib/finance-format"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { DatePicker } from "./date-picker"
import {
  FinanceField,
  MoneyFormInput,
  financeResponseError,
} from "./finance-form-field"
import { formatHistoryDate } from "./mailbox-reading-history"
import type { OutlookMailboxDTO } from "./outlook-bank-connection"

async function reviewNotice(input: NoticeReview, signal: AbortSignal) {
  const response = await fetch("/api/email-connection/reading/review", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(noticeReview.parse(input)),
  })
  if (!response.ok)
    throw new Error(
      await financeResponseError(
        response,
        "No se pudo revisar el aviso. Vuelve a intentarlo."
      )
    )
  return response.json()
}

export type NoticeDraft = { id: string; mailbox: OutlookMailboxDTO }

export function MailboxNoticeReview({
  notice,
  label,
  visibleIssues,
  onEditing,
  mailbox,
  reading,
  disabled,
  onReload,
  onBusy,
}: {
  notice: ReadingSummary
  label: string
  visibleIssues: string[]
  onEditing: (draft: NoticeDraft | null) => void
  mailbox: OutlookMailboxDTO
  reading: ReadingStatus
  disabled: boolean
  onReload: () => Promise<void>
  onBusy: (busy: boolean) => void
}) {
  const formId = useId()
  const [open, setOpen] = useState(false)
  const [details, setDetails] = useState<NoticeReviewDetails | null>(null)
  const [action, setAction] = useState<NoticeReview["action"] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRetry, setConfirmRetry] = useState(false)
  const requestPending = useRef(false)
  const request = useRef<AbortController | null>(null)
  const [needsReload, setNeedsReload] = useState(false)
  const form = useForm<NoticeCorrection>({
    resolver: zodResolver(noticeCorrection),
    defaultValues: {
      accountId: "",
      amount: Number(notice.amount ?? 0),
      currency: notice.currency === "USD" ? "USD" : "CLP",
      date: notice.date?.slice(0, 10) ?? "",
    },
  })
  const currency = useWatch({ control: form.control, name: "currency" })
  const { isDirty } = form.formState
  useEffect(() => {
    if (!isDirty) return
    onEditing({ id: notice.id, mailbox })
    return () => onEditing(null)
  }, [isDirty, notice.id, mailbox, onEditing])
  useEffect(() => () => request.current?.abort(), [])
  const busy = action !== null
  const locked = disabled || busy || needsReload
  const retryBlocked =
    mailbox.status !== "active"
      ? "Renueva o conecta este correo en Correos y permisos para volver a usar Luna."
      : reading.mode === "rules"
        ? "Activa Luna en Cómo leer los avisos y guarda el permiso antes de reintentar."
        : !reading.lunaAvailable
          ? "Luna no está disponible. Puedes corregir los datos a mano."
          : null
  const selection = {
    noticeId: notice.id,
    mailboxId: mailbox.id,
    revision: notice.revision ?? 0,
    permissionVersion: reading.permissionVersion,
  }

  async function run(
    action: NoticeReview["action"],
    correction?: NoticeCorrection
  ) {
    if (requestPending.current || disabled || needsReload) return
    const controller = new AbortController()
    request.current = controller
    if (action === "retry" && retryBlocked) return
    requestPending.current = true
    setAction(action)
    setError(null)
    onBusy(true)
    try {
      if (action === "correct" && correction) {
        await reviewNotice(
          { ...selection, ...correction, action: "correct" },
          controller.signal
        )
        if (controller.signal.aborted) return
        setNeedsReload(true)
        toast.success("Corrección guardada. Tus saldos siguen iguales.")
        form.reset(correction)
        try {
          await onReload()
          if (controller.signal.aborted) return
          setOpen(false)
          setDetails(null)
        } catch {
          setOpen(true)
          setError(
            "La corrección se guardó. Actualiza los avisos antes de volver a editarla."
          )
        }
      } else if (action === "inspect" || action === "retry") {
        const next: NoticeReviewDetails = await reviewNotice(
          {
            ...selection,
            action,
          },
          controller.signal
        )
        if (controller.signal.aborted) return
        setDetails(next)
        if (!details && !form.formState.isDirty) {
          const account = next.accounts.find(
            (item) =>
              item.id === next.correctedAccountId &&
              item.currency === notice.currency
          )
          form.reset({
            accountId: account?.id ?? "",
            amount: Number(notice.amount ?? 0),
            currency:
              account?.currency ?? (notice.currency === "USD" ? "USD" : "CLP"),
            date: notice.date?.slice(0, 10) ?? "",
          })
        }
        setConfirmRetry(false)
      }
    } catch (cause) {
      if (controller.signal.aborted) return
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudo revisar el aviso. Vuelve a intentarlo."
      )
    } finally {
      requestPending.current = false
      setAction(null)
      onBusy(false)
    }
  }

  const suggestion = details?.suggestion
  const suggestedAccount = details?.accounts.find(
    (account) =>
      account.id === suggestion?.accountId &&
      account.currency === suggestion.currency
  )
  const freshReading =
    details?.readingSource === "rules" || details?.readingSource === "luna"
  const issues = freshReading
    ? [...new Set(details?.issues ?? [])].filter(
        (issue) => issue !== "corrected"
      )
    : []
  const previousIssues = [
    ...new Set([
      ...(details?.previousIssues ?? notice.issues ?? []),
      ...(!freshReading ? (details?.issues ?? []) : []),
    ]),
  ].filter(
    (issue) =>
      issue !== "corrected" &&
      !issues.includes(issue) &&
      !visibleIssues.includes(issue)
  )

  const toggleLabel =
    action === "inspect"
      ? "Revisando aviso…"
      : open
        ? "Ocultar detalle"
        : notice.corrected
          ? "Ver detalle y editar"
          : "Revisar aviso"
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-3">
      <Button
        type="button"
        variant="secondary"
        disabled={disabled || busy || isDirty}
        aria-label={`${toggleLabel} · ${label}`}
        aria-expanded={open}
        aria-controls={open ? `${formId}-detail` : undefined}
        className="min-h-11 w-full whitespace-normal"
        onClick={() => {
          setOpen(!open)
          if (!open && !details) void run("inspect")
        }}
      >
        {action === "inspect" && (
          <Loader
            aria-hidden
            className="size-4 animate-spin motion-reduce:animate-none"
          />
        )}
        {toggleLabel}
      </Button>
      {open && (
        <div
          id={`${formId}-detail`}
          className="flex min-w-0 flex-col gap-4 border-t border-border pt-4"
        >
          {error && !confirmRetry && (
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
                setAction("inspect")
                setError(null)
                onBusy(true)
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
                  setAction(null)
                  onBusy(false)
                }
              }}
            >
              Actualizar avisos
            </Button>
          )}
          {details && (
            <>
              {suggestion && (
                <div className="flex min-w-0 flex-col gap-2 border-b border-border pb-4">
                  <h4 className="text-body font-semibold" role="status">
                    {details.readingSource === "luna"
                      ? "Propuesta actual de Luna"
                      : details.readingSource === "rules"
                        ? "Datos detectados al revisar"
                        : "Datos guardados del aviso"}
                  </h4>
                  <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-callout">
                    <dt className="text-ink-2">Tipo</dt>
                    <dd>
                      {
                        {
                          credit: "Aviso de abono",
                          order: "Orden de transferencia",
                          expense: "Gasto",
                          internal_payment: "Pago interno",
                        }[suggestion.kind]
                      }
                    </dd>
                    <dt className="text-ink-2">Cuenta</dt>
                    <dd className="wrap-anywhere">
                      {suggestedAccount
                        ? `${suggestedAccount.bank} •••• ${suggestedAccount.last4}`
                        : "Sin cuenta identificada"}
                    </dd>
                    <dt className="text-ink-2">Monto</dt>
                    <dd className="tabular-nums">
                      {formatMoney(suggestion.amount, suggestion.currency)}
                    </dd>
                    <dt className="text-ink-2">Fecha</dt>
                    <dd>{formatHistoryDate(suggestion.date)}</dd>
                  </dl>
                  <p className="text-caption text-ink-2">
                    Verifica estos datos en tu cartola. No se guardan
                    automáticamente.
                  </p>
                  {suggestedAccount && !notice.corrected && !isDirty && (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={locked}
                      className="h-auto min-h-11 px-2 py-2 whitespace-normal"
                      onClick={() => {
                        form.reset(
                          {
                            accountId: suggestedAccount.id,
                            amount: suggestion.amount,
                            currency: suggestion.currency,
                            date: suggestion.date,
                          },
                          { keepDefaultValues: true }
                        )
                      }}
                    >
                      Usar estos datos
                    </Button>
                  )}
                  {(notice.corrected || isDirty) && (
                    <p className="text-caption text-ink-2">
                      Se conserva tu corrección.
                    </p>
                  )}
                </div>
              )}
              {!freshReading && (
                <p className="text-callout text-ink-2">
                  Se muestran los datos guardados. No se volvió a leer el
                  correo.
                </p>
              )}
              {previousIssues.length > 0 && (
                <div className="space-y-1 text-callout text-ink-2">
                  <h4 className="font-semibold">
                    Advertencia de la lectura anterior
                  </h4>
                  {previousIssues.map((issue) => (
                    <p key={issue}>{issueLabel(issue)}</p>
                  ))}
                </div>
              )}
              {!!issues?.length && (
                <div className="space-y-1 text-callout text-ink-2">
                  <h4 className="font-semibold">Resultado de esta revisión</h4>
                  <ul aria-live="polite" className="space-y-1">
                    {issues.map((issue) => (
                      <li key={issue}>{issueLabel(issue)}</li>
                    ))}
                  </ul>
                </div>
              )}
              <form
                id={formId}
                noValidate
                onSubmit={(event) =>
                  void form.handleSubmit((values) => run("correct", values))(
                    event
                  )
                }
                className="flex min-w-0 flex-col gap-4"
              >
                <div className="space-y-1">
                  <h4 className="text-body font-semibold">Corregir aviso</h4>
                  <p className="text-caption text-ink-2">
                    Solo cambia este aviso. No crea movimientos ni modifica
                    saldos.
                  </p>
                </div>
                <fieldset
                  disabled={locked || details.accounts.length === 0}
                  className="flex min-w-0 flex-col gap-4"
                >
                  <Controller
                    name="accountId"
                    control={form.control}
                    render={({ field, fieldState }) => (
                      <FinanceField
                        id={`${formId}-account`}
                        label="Cuenta vinculada *"
                        error={fieldState.error?.message}
                      >
                        <Select
                          value={
                            field.value ? `${field.value}:${currency}` : ""
                          }
                          onValueChange={(value) => {
                            const account = details.accounts.find(
                              (item) => `${item.id}:${item.currency}` === value
                            )
                            if (!account) return
                            field.onChange(account.id)
                            if (currency !== account.currency) {
                              form.setValue("amount", 0, { shouldDirty: true })
                              form.setValue("currency", account.currency, {
                                shouldDirty: true,
                                shouldValidate: true,
                              })
                            }
                          }}
                          disabled={locked || details.accounts.length === 0}
                          required
                        >
                          <SelectTrigger
                            id={`${formId}-account`}
                            ref={field.ref}
                            onBlur={field.onBlur}
                            aria-invalid={!!fieldState.error}
                            aria-describedby={
                              fieldState.error
                                ? `${formId}-account-error`
                                : undefined
                            }
                            className="min-h-11 w-full text-left whitespace-normal data-[size=default]:h-auto"
                          >
                            <SelectValue placeholder="Elige una cuenta" />
                          </SelectTrigger>
                          <SelectContent>
                            {details.accounts.map((account) => (
                              <SelectItem
                                key={`${account.id}:${account.currency}`}
                                value={`${account.id}:${account.currency}`}
                              >
                                {account.bank} ·{" "}
                                {account.type === "credit_card"
                                  ? "Tarjeta"
                                  : "Cuenta"}{" "}
                                •••• {account.last4} · {account.currency}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FinanceField>
                    )}
                  />
                  <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                    <Controller
                      name="amount"
                      control={form.control}
                      render={({ field, fieldState }) => (
                        <FinanceField
                          id={`${formId}-amount`}
                          label={`Monto (${currency}) *`}
                          error={fieldState.error?.message}
                        >
                          <MoneyFormInput
                            id={`${formId}-amount`}
                            ref={field.ref}
                            name={field.name}
                            onBlur={field.onBlur}
                            value={field.value}
                            onValueChange={field.onChange}
                            currency={currency}
                            required
                            aria-invalid={!!fieldState.error}
                            aria-describedby={
                              fieldState.error
                                ? `${formId}-amount-error`
                                : undefined
                            }
                            className="min-h-11 tabular-nums"
                          />
                        </FinanceField>
                      )}
                    />
                    <Controller
                      name="date"
                      control={form.control}
                      render={({ field, fieldState }) => (
                        <FinanceField
                          id={`${formId}-date`}
                          label="Fecha *"
                          error={fieldState.error?.message}
                        >
                          <DatePicker
                            id={`${formId}-date`}
                            value={field.value}
                            onChange={field.onChange}
                            fromDate="2000-01-01"
                            toDate={todayKey()}
                            invalid={!!fieldState.error}
                            describedBy={
                              fieldState.error
                                ? `${formId}-date-error`
                                : undefined
                            }
                          />
                        </FinanceField>
                      )}
                    />
                  </div>
                </fieldset>
                {details.accounts.length === 0 && (
                  <p className="text-callout text-warning">
                    Vincula una cuenta propia activa para corregir este aviso.
                    Después vuelve a cargar el detalle.
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={locked || !isDirty}
                    onClick={() => form.reset()}
                    className="h-auto min-h-11 px-2 py-2 whitespace-normal"
                  >
                    Deshacer
                  </Button>
                  <Button
                    type="submit"
                    form={formId}
                    disabled={
                      locked || !isDirty || details.accounts.length === 0
                    }
                    className="h-auto min-h-11 px-2 py-2 whitespace-normal"
                  >
                    {action === "correct" && (
                      <Loader
                        aria-hidden
                        className="size-4 animate-spin motion-reduce:animate-none"
                      />
                    )}
                    {action === "correct"
                      ? "Guardando corrección…"
                      : "Guardar corrección"}
                  </Button>
                </div>
                {isDirty && (
                  <p role="status" className="text-caption text-ink-2">
                    Guarda o deshaz tu corrección para salir de este aviso.
                  </p>
                )}
              </form>
            </>
          )}
          {(!details || details.accounts.length === 0) && !busy && (
            <Button
              type="button"
              variant="secondary"
              disabled={locked}
              onClick={() => void run("inspect")}
              className="h-auto min-h-11 px-2 py-2 whitespace-normal"
            >
              Volver a cargar detalle
            </Button>
          )}
          <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={locked || !!retryBlocked}
              aria-label={`Reintentar con Luna · ${label}`}
              onClick={() => {
                setError(null)
                setConfirmRetry(true)
              }}
              className="h-auto min-h-11 px-2 py-2 whitespace-normal"
            >
              Reintentar con Luna
            </Button>
            <p className="text-caption text-ink-2">
              {retryBlocked ??
                `Revisa solo este aviso. Usa créditos de OpenAI si confirmas. ${reading.lunaContext ? "También enviará la frase de la operación con datos ocultos, según tu permiso activo." : "La frase de la operación no se enviará: el permiso opcional está apagado."}`}
            </p>
          </div>
        </div>
      )}
      <AlertDialog
        open={confirmRetry}
        onOpenChange={(value) => {
          if (!busy) setConfirmRetry(value)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reintentar este aviso con Luna</AlertDialogTitle>
            <AlertDialogDescription>
              {label}. Se usarán créditos de OpenAI para leer el banco, las
              palabras y las etiquetas de este aviso.{" "}
              {reading.lunaContext
                ? "Incluye la frase de la operación con los datos personales ocultos."
                : "No se enviará la frase de la operación."}{" "}
              Tu corrección y tus saldos se conservan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-callout text-destructive">
              {error}
            </p>
          )}
          {retryBlocked && (
            <p className="text-callout text-warning">{retryBlocked}</p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={locked || !!retryBlocked}
              onClick={(event) => {
                event.preventDefault()
                void run("retry")
              }}
            >
              {action === "retry" && (
                <Loader
                  aria-hidden
                  className="size-4 animate-spin motion-reduce:animate-none"
                />
              )}
              {action === "retry"
                ? "Reintentando…"
                : "Confirmar y usar créditos"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
