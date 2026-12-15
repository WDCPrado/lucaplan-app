"use client"

import { useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { ArrowLeftRight, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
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
import {
  ownTransferActionSchema,
  ownTransferAccountNumberSchema,
  ownTransferRutSchema,
  type OwnTransferAction,
  type OwnTransferView,
} from "@/lib/own-transfer-schemas"
import { formatCLP } from "@/lib/finance-format"
import { FinanceField } from "../finance-form-field"
import { ownTransfersRequest } from "./http"

const BANKS = {
  bancochile: "Banco de Chile",
  machbank: "MACHBANK",
  bice: "Banco BICE",
} as const
const bankName = (key: string) => BANKS[key as keyof typeof BANKS] ?? key
const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "No se pudo guardar. Intenta nuevamente."
type Act = (action: OwnTransferAction) => Promise<boolean>

/** Permanece en Cuentas; las otras entradas comparten las actualizaciones al guardar o conectar. */
export function OwnTransfersEntry({
  accountId,
  pending = 0,
}: {
  accountId?: string
  pending?: number
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<OwnTransferView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const revision = useRef(0)
  async function load() {
    const requestRevision = ++revision.current
    setLoadError(null)
    setError(null)
    setNotice(null)
    setView(null)
    try {
      const result = await ownTransfersRequest()
      if (revision.current === requestRevision) setView(result)
    } catch (e) {
      if (revision.current === requestRevision) setLoadError(errorMessage(e))
    }
  }

  const act: Act = async (action) => {
    if (working.current) return false
    working.current = true
    ++revision.current
    setBusy(true)
    setError(null)
    setLoadError(null)
    setNotice(null)
    try {
      // Cada lote respeta el límite del contrato, incluso con más de 500 gastos históricos.
      const actions: OwnTransferAction[] =
        action.action === "review"
          ? Array.from(
              { length: Math.ceil(action.transactionIds.length / 500) },
              (_, i) => ({
                ...action,
                transactionIds: action.transactionIds.slice(
                  i * 500,
                  (i + 1) * 500
                ),
              })
            )
          : [action]
      for (const next of actions) setView(await ownTransfersRequest(next))
      setNotice(
        action.action === "scan"
          ? "Búsqueda terminada. Revisa las sugerencias y los gastos anteriores disponibles."
          : action.action === "rut"
            ? "RUT guardado. Las sugerencias usarán esta identificación."
            : action.action === "review"
              ? action.decision === "apply"
                ? "Gastos reclasificados como traspasos propios."
                : "Revisión omitida. Los gastos mantienen su clasificación."
              : "Destino guardado. Los gastos anteriores solo cambian si los reclasificas abajo."
      )
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      working.current = false
      setBusy(false)
      router.refresh()
    }
  }
  const visibleError = error ?? loadError
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true)
          void load()
        }}
        className="press flex min-h-11 w-full items-center gap-3 py-2 text-left hover:bg-secondary"
      >
        <ArrowLeftRight aria-hidden className="size-5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block text-callout font-semibold text-primary">
            Traspasos propios
          </span>
          <span aria-live="polite" className="block text-caption text-ink-2">
            {pending ? `${pending} por revisar` : "Gestionar mis destinos"}
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
      </button>
      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        dismissible={!busy}
        title="Traspasos propios"
      >
        <div className="flex min-w-0 flex-col gap-6" aria-busy={busy}>
          <p className="text-callout text-ink-2">
            Identifica las cuentas que son tuyas para reconocer tus traspasos.
            Confirmar un destino no cambia tus gastos anteriores.
          </p>
          {visibleError && (
            <div role="alert" className="text-callout text-destructive">
              {visibleError}
              <Button
                type="button"
                variant="link"
                disabled={busy}
                onClick={() => {
                  setError(null)
                  void load()
                }}
              >
                Reintentar consulta
              </Button>
            </div>
          )}
          {busy && (
            <p role="status" className="text-callout text-ink-2">
              Procesando la solicitud…
            </p>
          )}
          {notice && (
            <p role="status" className="text-callout text-ink-2">
              {notice}
            </p>
          )}
          {!view ? (
            <p role="status" className="text-callout text-ink-2">
              {visibleError
                ? "Puedes volver a intentar cargar tus destinos."
                : "Cargando destinos…"}
            </p>
          ) : (
            <>
              <RutForm hasRut={view.hasRut} busy={busy} act={act} />
              {view.hasAmbiguous && (
                <p role="status" className="text-callout">
                  Hay cuentas del mismo banco con la misma terminación. Para distinguirlas, registra el número completo de cada cuenta propia.
                </p>
              )}
              <RegisterForm
                key={accountId ?? "all"}
                view={view}
                accountId={accountId}
                busy={busy}
                act={act}
              />
              <ModalSection title="Destinos confirmados" plain>
                {view.targets.length === 0 ? (
                  <p className="text-callout text-ink-2">
                    Aún no has registrado destinos propios.
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {view.targets.map((target, index) => (
                      <li
                        key={`${target.bankKey}-${target.last4}-${index}`}
                        className="py-3 text-callout"
                      >
                        <p className="font-semibold">
                          {bankName(target.bankKey)} · •••• {target.last4}
                        </p>
                        <p className="text-ink-2">
                          {view.accounts.find((a) => a.id === target.accountId)
                            ?.name ??
                            (target.accountId
                              ? "Cuenta vinculada"
                              : "Sin cuenta vinculada")}
                        </p>
                        {!target.accountId && (
                          <p className="text-caption text-ink-3">
                            Al conectar este banco, ingresa de nuevo el número
                            bancario arriba y elige la cuenta para vincularla.
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </ModalSection>
              <ModalSection
                title={`Sugerencias (${view.suggestions.length})`}
                plain
                footer="Solo se proponen destinos cuyo RUT coincide con el tuyo. Confirmar propiedad no reclasifica gastos anteriores."
              >
                {!view.suggestions.length ? (
                  <p className="text-callout text-ink-2">
                    Sin sugerencias pendientes.
                  </p>
                ) : (
                  view.suggestions.map((s) => (
                    <SuggestionForm
                      key={s.transactionId}
                      suggestion={s}
                      view={view}
                      busy={busy}
                      act={act}
                    />
                  ))
                )}
              </ModalSection>
              <HistoryReview history={view.history} busy={busy} act={act} />
              <ModalSection
                title="Buscar destinos anteriores"
                plain
                footer="Relee los correos de operaciones que ya existen en Luca Plan. Después podrás confirmar destinos y revisar sus gastos."
              >
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void act({ action: "scan" })}
                >
                  Buscar en correos anteriores
                </Button>
                {!view.hasRut && (
                  <p className="mt-2 text-caption text-ink-3">
                    Guarda tu RUT para recibir sugerencias de cuentas sin
                    registrar.
                  </p>
                )}
              </ModalSection>
            </>
          )}
        </div>
      </ResponsiveModal>
    </>
  )
}

function RutForm({
  hasRut,
  busy,
  act,
}: {
  hasRut: boolean
  busy: boolean
  act: Act
}) {
  const uid = useId()
  const schema = ownTransferActionSchema.options[0]
  const form = useForm<
    z.input<typeof schema>,
    unknown,
    z.output<typeof schema>
  >({
    resolver: zodResolver(schema),
    defaultValues: { action: "rut", rut: "" },
  })
  const [editing, setEditing] = useState(false)
  if (hasRut && !editing)
    return (
      <ModalSection title="Mi RUT" plain>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-callout text-ink-2">
            RUT guardado para identificar sugerencias.
          </p>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            Cambiar RUT
          </Button>
        </div>
      </ModalSection>
    )
  return (
    <form
      id={`${uid}-rut-form`}
      onSubmit={form.handleSubmit(async (values) => {
        if (await act(values)) {
          form.reset()
          setEditing(false)
        }
      })}
    >
      <ModalSection
        title="Mi RUT"
        plain
        footer="Lo usamos para reconocer destinos a tu nombre."
      >
        <Controller
          control={form.control}
          name="rut"
          render={({ field, fieldState }) => (
            <FinanceField
              id={`${uid}-rut`}
              label="RUT"
              required
              error={fieldState.error?.message}
            >
              <Input
                {...field}
                id={`${uid}-rut`}
                required
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                disabled={busy}
                maxLength={ownTransferRutSchema.in.maxLength ?? 12}
                placeholder="12.345.678-5"
                aria-invalid={!!fieldState.error}
                aria-describedby={
                  fieldState.error ? `${uid}-rut-error` : undefined
                }
                onChange={(e) => {
                  const raw = e.target.value
                    .replace(/[^0-9kK]/g, "")
                    .slice(0, 9)
                    .toUpperCase()
                  field.onChange(
                    raw.length < 2
                      ? raw
                      : `${raw.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${raw.slice(-1)}`
                  )
                }}
              />
            </FinanceField>
          )}
        />
      </ModalSection>
      <ModalActions
        primary={{
          label: "Guardar RUT",
          form: `${uid}-rut-form`,
          disabled: busy || !form.formState.isDirty,
        }}
        cancel={
          hasRut
            ? {
                label: "Cancelar",
                onClick: () => {
                  form.reset()
                  setEditing(false)
                },
                disabled: busy,
              }
            : undefined
        }
      />
    </form>
  )
}

function AccountSelect({
  id,
  accounts,
  value,
  onChange,
  disabled,
  error,
}: {
  id: string
  accounts: OwnTransferView["accounts"]
  value: string | null
  onChange: (value: string | null) => void
  disabled: boolean
  error?: string
}) {
  return (
    <FinanceField
      id={id}
      label="Vincular a cuenta conectada (opcional)"
      error={error}
    >
      <Select
        value={value ?? "none"}
        onValueChange={(v) => onChange(v === "none" ? null : v)}
        disabled={disabled}
      >
        <SelectTrigger
          id={id}
          className="min-h-11 w-full"
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">Sin cuenta vinculada</SelectItem>
          {accounts.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.name}
              {a.last4 ? ` · •••• ${a.last4}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FinanceField>
  )
}

function RegisterForm({
  view,
  accountId,
  busy,
  act,
}: {
  view: OwnTransferView
  accountId?: string
  busy: boolean
  act: Act
}) {
  const uid = useId()
  const schema = ownTransferActionSchema.options[1]
  const initial = view.accounts.find((a) => a.id === accountId)
  const form = useForm<
    z.input<typeof schema>,
    unknown,
    z.output<typeof schema>
  >({
    resolver: zodResolver(schema),
    defaultValues: {
      action: "register",
      bankKey:
        initial && initial.bankKey in BANKS
          ? (initial.bankKey as keyof typeof BANKS)
          : "bancochile",
      accountNumber: "",
      accountId: initial?.id ?? null,
    },
  })
  const bank = useWatch({ control: form.control, name: "bankKey" })
  return (
    <form
      id={`${uid}-register`}
      onSubmit={form.handleSubmit(async (values) => {
        if (await act(values)) form.reset({ ...values, accountNumber: "" })
      })}
    >
      <ModalSection
        title="Registrar una cuenta propia"
        plain
        footer="Puedes registrar un destino sin conectar ese banco. Para vincular un destino que ya es propio, vuelve a ingresar su número bancario y selecciona la cuenta del mismo banco."
      >
        <div className="grid grid-cols-1 gap-4">
          <Controller
            control={form.control}
            name="bankKey"
            render={({ field, fieldState }) => (
              <FinanceField
                id={`${uid}-bank`}
                label="Banco"
                required
                error={fieldState.error?.message}
              >
                <Select
                  value={field.value}
                  onValueChange={(v) => {
                    field.onChange(v)
                    form.setValue("accountId", null, { shouldDirty: true })
                  }}
                  disabled={busy}
                  required
                >
                  <SelectTrigger
                    id={`${uid}-bank`}
                    className="min-h-11 w-full"
                    aria-invalid={!!fieldState.error}
                    aria-describedby={
                      fieldState.error ? `${uid}-bank-error` : undefined
                    }
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(BANKS).map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FinanceField>
            )}
          />
          <Controller
            control={form.control}
            name="accountNumber"
            render={({ field, fieldState }) => (
              <FinanceField
                id={`${uid}-number`}
                label="Número de cuenta bancaria"
                required
                error={fieldState.error?.message}
                hint="Ingresa el número real de la cuenta, no el número de tu tarjeta."
              >
                <Input
                  {...field}
                  id={`${uid}-number`}
                  required
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={ownTransferAccountNumberSchema.in.maxLength ?? 64}
                  disabled={busy}
                  aria-invalid={!!fieldState.error}
                  aria-describedby={`${uid}-number-hint${fieldState.error ? ` ${uid}-number-error` : ""}`}
                  onChange={(e) =>
                    field.onChange(
                      e.target.value
                        .replace(/\D/g, "")
                        .slice(
                          0,
                          ownTransferAccountNumberSchema.in.maxLength ?? 64
                        )
                    )
                  }
                />
              </FinanceField>
            )}
          />
          <Controller
            control={form.control}
            name="accountId"
            render={({ field, fieldState }) => (
              <AccountSelect
                id={`${uid}-account`}
                accounts={view.accounts.filter((a) => a.bankKey === bank)}
                value={field.value}
                onChange={field.onChange}
                disabled={busy}
                error={fieldState.error?.message}
              />
            )}
          />
        </div>
      </ModalSection>
      <ModalActions
        primary={{
          label: "Registrar destino propio",
          form: `${uid}-register`,
          disabled: busy || !form.formState.isDirty,
        }}
      />
    </form>
  )
}

function SuggestionForm({
  suggestion,
  view,
  busy,
  act,
}: {
  suggestion: OwnTransferView["suggestions"][number]
  view: OwnTransferView
  busy: boolean
  act: Act
}) {
  const uid = useId()
  const schema = ownTransferActionSchema.options[2]
  const form = useForm<z.input<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      action: "confirm",
      transactionId: suggestion.transactionId,
      accountId: null,
    },
  })
  return (
    <form
      id={`${uid}-confirm`}
      className="flex flex-col gap-3 py-3"
      onSubmit={form.handleSubmit((values) =>
        act(values).then(() => undefined)
      )}
    >
      <p className="text-callout font-semibold">
        {bankName(suggestion.bankKey)} · •••• {suggestion.last4}
      </p>
      <Controller
        control={form.control}
        name="accountId"
        render={({ field, fieldState }) => (
          <AccountSelect
            id={`${uid}-account`}
            accounts={view.accounts.filter(
              (a) => a.bankKey === suggestion.bankKey
            )}
            value={field.value}
            onChange={field.onChange}
            disabled={busy}
            error={fieldState.error?.message}
          />
        )}
      />
      <Button
        type="submit"
        form={`${uid}-confirm`}
        variant="secondary"
        className="min-h-11 self-start"
        disabled={busy}
      >
        Confirmar que es mía
      </Button>
    </form>
  )
}

function HistoryReview({
  history,
  busy,
  act,
}: {
  history: OwnTransferView["history"]
  busy: boolean
  act: Act
}) {
  const uid = useId()
  const total = history.reduce((sum, row) => sum + row.amount, 0)
  return (
    <ModalSection
      title="Gastos anteriores por revisar"
      plain
      footer="Al reclasificar, salen del gasto del plan. Si la cuenta de destino está conectada, se abona solo lo que falta desde su último saldo confirmado. Omitir mantiene los gastos."
    >
      {!history.length ? (
        <p className="text-callout text-ink-2">
          No hay gastos anteriores pendientes para destinos confirmados.
        </p>
      ) : (
        <>
          <p className="mb-3 text-callout font-semibold tabular-nums">
            {history.length} movimientos · {formatCLP(total)} CLP
          </p>
          <ul className="divide-y divide-border">
            {history.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-start justify-between gap-2 py-3 text-callout"
              >
                <div className="min-w-0">
                  <p className="font-semibold">
                    {bankName(row.bankKey)} · •••• {row.last4}
                  </p>
                  <p className="break-words text-ink-2">{row.source}</p>
                  <p className="text-caption text-ink-3">
                    {new Date(row.date).toLocaleDateString("es-CL", {
                      timeZone: "UTC",
                    })}
                  </p>
                </div>
                <span className="shrink-0 tabular-nums">
                  {formatCLP(row.amount)}
                </span>
              </li>
            ))}
          </ul>
          <ModalActions
            cancel={{
              label: "Omitir revisión",
              disabled: busy,
              onClick: () =>
                void act({
                  action: "review",
                  transactionIds: history.map((row) => row.id),
                  decision: "skip",
                }),
            }}
            primary={{
              label: "Reclasificar todos",
              disabled: busy,
              onClick: () =>
                void act({
                  action: "review",
                  transactionIds: history.map((row) => row.id),
                  decision: "apply",
                }),
            }}
          />
          <p id={`${uid}-history-hint`} className="text-caption text-ink-3">
            Solo se muestran movimientos editables de destinos que ya
            confirmaste como propios.
          </p>
        </>
      )}
    </ModalSection>
  )
}
