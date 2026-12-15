"use client"

import { useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Landmark,
  ListChecks,
  MailSearch,
  Plus,
  IdCard,
  type LucideIcon,
} from "lucide-react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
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
import { plural } from "@/lib/bank-setup-guidance"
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
          ? "Búsqueda terminada. Puedes revisar los resultados en cada sección."
          : action.action === "rut"
            ? "RUT guardado. Ahora puedes confirmar las cuentas que coincidan con tu RUT."
            : action.action === "review"
              ? action.decision === "apply"
                ? "Gastos reclasificados como traspasos propios."
                : "Revisión omitida. Los gastos mantienen su clasificación."
              : "Cuenta confirmada. Tus gastos anteriores se mantienen hasta que los revises."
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
            {pending
              ? `${pending} por revisar`
              : "Identificar transferencias entre mis cuentas"}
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
        <div
          className="flex min-w-0 flex-col gap-5 wrap-anywhere has-[[data-slot=modal-footer]]:pb-[calc(var(--pad-sheet)+env(safe-area-inset-bottom))]"
          aria-busy={busy}
        >
          <p className="text-callout text-ink-2">
            Cuando mueves plata entre tus cuentas, Luca Plan puede reconocer el
            traspaso y evitar que cuente como gasto.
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
                ? "Puedes volver a intentar cargar tus cuentas."
                : "Cargando tus cuentas…"}
            </p>
          ) : (
            <>
              <ModalSection
                title="Mis cuentas"
                className="divide-y divide-border"
              >
                {view.targets.length > 0 && (
                  <ul
                    aria-label="Cuentas confirmadas"
                    className="divide-y divide-border"
                  >
                    {view.targets.map((target, index) => {
                      const account = view.accounts.find(
                        (a) => a.id === target.accountId
                      )
                      const bank = bankName(target.bankKey)
                      return (
                        <li
                          key={`${target.bankKey}-${target.last4}-${index}`}
                          className="flex items-center gap-3 px-4 py-3"
                        >
                          <Landmark
                            aria-hidden
                            className="size-5 shrink-0 text-ink-2"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold">
                              {bank} · •••• {target.last4}
                            </p>
                            <p className="text-caption text-ink-2">
                              {target.accountId
                                ? (account?.name ?? "Cuenta propia confirmada")
                                : "Cuenta propia sin vincular. Para vincularla, vuelve a registrarla y elige la cuenta conectada."}
                            </p>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
                <TransferSection
                  icon={Plus}
                  title="Registrar una cuenta"
                  description="Agrega una cuenta por su número, incluso si el banco no está conectado."
                >
                  <RegisterForm
                    key={accountId ?? "all"}
                    view={view}
                    accountId={accountId}
                    busy={busy}
                    act={act}
                  />
                </TransferSection>
                <TransferSection
                  icon={IdCard}
                  title="Sugerencias por RUT"
                  count={view.suggestions.length}
                  description={
                    view.hasAmbiguous
                      ? "Hay cuentas con la misma terminación. Registra sus números completos."
                      : !view.hasRut
                        ? "Guarda tu RUT para encontrar cuentas a tu nombre. Es opcional."
                        : view.suggestions.length
                          ? "Revisa las cuentas que encontramos con tu RUT."
                          : "Sin sugerencias pendientes. Aquí puedes cambiar tu RUT."
                  }
                >
                  <RutForm hasRut={view.hasRut} busy={busy} act={act} />
                  {view.hasAmbiguous && (
                    <p role="status" className="text-ink-2">
                      Hay cuentas del mismo banco con la misma terminación. En
                      «Registrar una cuenta», ingresa el número completo de cada
                      una.
                    </p>
                  )}
                  {view.suggestions.map((s) => (
                    <SuggestionForm
                      key={s.transactionId}
                      suggestion={s}
                      view={view}
                      busy={busy}
                      act={act}
                    />
                  ))}
                </TransferSection>
              </ModalSection>

              <ModalSection
                title="Transferencias anteriores"
                className="divide-y divide-border"
              >
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act({ action: "scan" })}
                  className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-3 disabled:opacity-45"
                >
                  <MailSearch
                    aria-hidden
                    className="size-5 shrink-0 text-primary"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-primary">
                      Buscar en correos
                    </span>
                    <span className="mt-1 block text-caption text-ink-2">
                      Revisa comprobantes ya importados para detectar traspasos.
                      Tus gastos siguen igual.
                    </span>
                  </span>
                </button>
                {view.history.length > 0 ? (
                  <TransferSection
                    icon={ListChecks}
                    title="Revisar gastos"
                    count={view.history.length}
                    description="Corrige traspasos entre tus cuentas que se registraron como gastos."
                  >
                    <HistoryReview
                      history={view.history}
                      busy={busy}
                      act={act}
                    />
                  </TransferSection>
                ) : (
                  <p className="px-4 py-3 text-callout text-ink-2">
                    No hay gastos por revisar.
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

// Cada acción pertenece a su sección. El pie fijo del modal taparía las filas siguientes.
const sectionActions = "static mx-0 mt-3 bg-transparent px-0 py-0 md:pb-0"

function TransferSection({
  icon: Icon,
  title,
  description,
  count,
  children,
}: {
  icon: LucideIcon
  title: string
  description: string
  count?: number
  children: React.ReactNode
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-3 rounded-t-[inherit] px-4 py-3 text-left hover:bg-surface-3 data-[state=closed]:rounded-b-[inherit] data-[state=open]:bg-surface-3">
        <Icon aria-hidden className="size-5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">
            {title}
            {count ? ` (${count})` : ""}
          </span>
          <span className="mt-1 block text-caption text-ink-2">
            {description}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-ink-2 group-data-[state=open]:rotate-180"
        />
      </CollapsibleTrigger>
      {/* Mantener el formulario montado conserva lo escrito al consultar otra sección. */}
      <CollapsibleContent
        forceMount
        className="flex min-w-0 flex-col gap-3 border-t border-rule-strong p-4 text-callout data-[state=closed]:hidden"
      >
        {children}
      </CollapsibleContent>
    </Collapsible>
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-callout text-ink-2">RUT guardado.</p>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onClick={() => setEditing(true)}
        >
          Cambiar RUT
        </Button>
      </div>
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
      <ModalSection plain>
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
        className={sectionActions}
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
  if (!accounts.length) return null
  return (
    <FinanceField id={id} label="Cuenta conectada (opcional)" error={error}>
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
        plain
        footer="Los gastos anteriores se mantienen hasta que los cambies en «Revisar gastos»."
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
        className={sectionActions}
        primary={{
          label: "Registrar cuenta",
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
        className="h-auto min-h-11 max-w-full self-start py-2 whitespace-normal"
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
  const total = history.reduce((sum, row) => sum + row.amount, 0)
  return (
    <>
      <p className="font-semibold tabular-nums">
        {plural(history.length, "movimiento", "movimientos")} ·{" "}
        {formatCLP(total)} CLP
      </p>
      <p className="text-ink-2">
        Al marcar estos movimientos como traspasos, dejan de contar como gastos.
        Si la cuenta está vinculada, se abona solo lo que falta desde el último
        saldo confirmado. Si omites la revisión, se mantienen como gastos.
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
        className={sectionActions}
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
          label:
            history.length === 1
              ? "Marcar como traspaso"
              : "Marcar todos como traspasos",
          disabled: busy,
          onClick: () =>
            void act({
              action: "review",
              transactionIds: history.map((row) => row.id),
              decision: "apply",
            }),
        }}
      />
    </>
  )
}
