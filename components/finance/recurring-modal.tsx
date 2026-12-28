"use client"

import { cn } from "@/lib/utils"
import { useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowUpRight, Loader } from "lucide-react"
import { toast } from "sonner"

import {
  ModalDangerRow,
  ModalSection,
  modalActionRow,
  ResponsiveModal,
} from "@/components/ui/responsive-modal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { haptic } from "@/lib/haptics"
import { formatMoney, todayKey } from "@/lib/finance-format"
import {
  RECURRING_URL_MAX,
  linkHost,
  recurringUrlSchema,
} from "@/lib/schemas/recurring-url"
import { useMoneyInput } from "@/hooks/use-money-input"
import { FinanceField } from "./finance-form-field"
import { CategoryIcon } from "./category-icons"
import { DatePicker } from "./transaction-modal"
import { Segmented } from "./segmented"
import { DayOfMonthPicker } from "./day-of-month-picker"
import {
  RecurringLinkPicker,
  type CandidateFilters,
} from "./recurring-link-picker"
import { Money, type CurrencyCode } from "@/arch/v1/domain/finance/money"
import {
  isValidTolerance,
  toleranceRange,
} from "@/arch/v1/domain/finance/recurring.domain"
import type {
  AccountDTO,
  CategoryDTO,
  RecurringDTO,
  RecurringCandidateDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

const PERIODICITIES = [
  { value: "monthly", label: "Mensual" },
  { value: "biweekly", label: "Quincenal" },
  { value: "yearly", label: "Anual" },
]

// Qué escritura está en curso: la acción tocada muestra su spinner y todas quedan deshabilitadas.
type Busy = "save" | "paid" | "pick" | "toggle" | "undo" | "delete" | null

// Modal de plantilla recurrente (crear/editar). El monto base no es el monto exacto del cargo: es
// el centro del rango ± tolerancia con el que se reconoce el cobro cuando llega por correo.
// Valores con los que se abre el formulario al crear desde un movimiento: la creación nunca es
// directa, el usuario revisa y confirma (el monto del cargo es solo el centro del rango).
export type RecurringPreset = {
  label?: string // nombre inicial editable (por defecto, la descripción del movimiento)
  accountId?: string
  categoryId?: string | null
  baseAmount?: number
  dayOfMonth?: number
  // Movimiento desde el que se abre el formulario: al guardar queda vinculado como la ejecución
  // de su período (así aparece marcado como recurrente y no se duplica el comprometido del mes).
  sourceTransactionId?: string
}

export function RecurringModal({
  open,
  onOpenChange,
  onSaved,
  accounts: visibleAccounts,
  categories,
  template,
  preset,
  periodNote,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onSaved?: () => void
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  template?: RecurringDTO | null // null/undefined = crear
  preset?: RecurringPreset | null // precarga al crear desde un movimiento
  periodNote?: string
}) {
  const router = useRouter()
  // Id por instancia: el botón del pie envía este formulario con `form=`, y un modal anidado
  // puede montar otro igual.
  const formId = `recurring-form-${useId()}`
  const [label, setLabel] = useState(template?.label ?? preset?.label ?? "")
  // La cuenta de una recurrente existente puede estar oculta porque su banco se desconectó: se
  // conserva como opción, para no moverla de cuenta al guardar otro cambio.
  const accounts: Pick<AccountDTO, "id" | "name" | "currency">[] =
    template && !visibleAccounts.some((a) => a.id === template.accountId)
      ? [
          {
            id: template.accountId,
            name: `${template.accountName} (desconectada)`,
            currency: template.currency,
          },
          ...visibleAccounts,
        ]
      : visibleAccounts
  const [accountId, setAccountId] = useState(
    template?.accountId ?? preset?.accountId ?? accounts[0]?.id ?? ""
  )
  // La categoría siempre viene del movimiento de origen (creación) o de la plantilla (edición):
  // no se elige aquí, es de solo lectura.
  const categoryId = template?.categoryId ?? preset?.categoryId ?? null
  const [tolerancePct, setTolerancePct] = useState(template?.tolerancePct ?? 10)
  const [customTolerance, setCustomTolerance] = useState<string | null>(() => {
    const initial = template?.tolerancePct ?? 10
    return initial > 50 || initial % 5 !== 0 ? String(initial) : null
  })
  const customToleranceId = `${formId}-tolerance`
  const invalidTolerance =
    customTolerance !== null &&
    (!/^\d+$/.test(customTolerance.trim()) ||
      !isValidTolerance(Number(customTolerance)))
  const [periodicity, setPeriodicity] = useState<string>(
    template?.periodicity ?? "monthly"
  )
  const [day, setDay] = useState(
    template?.dayOfMonth ?? preset?.dayOfMonth ?? 1
  )
  // Fin de vigencia: vacío = indefinida (nunca termina), que es el caso normal.
  const [endDate, setEndDate] = useState(
    template?.endDate ? template.endDate.slice(0, 10) : ""
  )
  const [withEnd, setWithEnd] = useState(!!template?.endDate)
  // Enlace al portal donde se paga (opcional): se escribe libre y se normaliza al guardar.
  const urlId = `${formId}-url`
  const [url, setUrl] = useState(template?.url ?? "")
  const [urlError, setUrlError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const saving = busy !== null
  // Selector de un movimiento existente como cobro del período. null = cargando.
  const [pickerOpen, setPickerOpen] = useState(false)
  const [candidates, setCandidates] = useState<
    RecurringCandidateDTO[] | null | "error"
  >(null)
  const [filters, setFilters] = useState<CandidateFilters>({
    q: "",
    days: 10,
  })
  // Cada carga lleva un número: si cambia un filtro o se reabre la lista antes de que llegue la
  // anterior, la vieja no pisa a la nueva.
  const reqRef = useRef(0)
  const typingRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const inheritedCategory = categories.find((c) => c.id === categoryId)
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0]
  const currency = (account?.currency as CurrencyCode) ?? "CLP"
  const money = useMoneyInput(
    currency,
    template?.baseAmount ?? preset?.baseAmount ?? 0
  )
  const needsDay = periodicity !== "biweekly"
  // Editar sin cambios no guarda nada: el check queda gris, como en los movimientos.
  const dirty =
    !template ||
    label.trim() !== template.label ||
    accountId !== template.accountId ||
    money.value !== template.baseAmount ||
    tolerancePct !== template.tolerancePct ||
    periodicity !== template.periodicity ||
    (needsDay && day !== (template.dayOfMonth ?? 1)) ||
    (endDate || null) !==
      (template.endDate ? template.endDate.slice(0, 10) : null) ||
    url.trim() !== (template.url ?? "")
  const canSave =
    dirty &&
    !!label.trim() &&
    !!account &&
    !!categoryId &&
    money.value > 0 &&
    !invalidTolerance &&
    (!needsDay || (day >= 1 && day <= 31)) &&
    !saving

  const { min, max } = toleranceRange({
    baseAmount: Money.of(money.value, currency),
    tolerancePct,
  })
  const sliderValue = Math.min(50, tolerancePct)

  function changeCustomTolerance(raw: string) {
    setCustomTolerance(raw)
    const value = Number(raw)
    if (/^\d+$/.test(raw.trim()) && isValidTolerance(value)) {
      setTolerancePct(value)
    }
  }

  // Valida el enlace con el esquema compartido; devuelve el valor normalizado o undefined si falla.
  function parseUrl(): string | null | undefined {
    const parsed = recurringUrlSchema.safeParse(url)
    if (parsed.success) return parsed.data
    setUrlError(parsed.error.issues[0]?.message ?? "Enlace no válido")
    return undefined
  }

  async function save() {
    if (!canSave || !account || !categoryId) return
    const nextUrl = parseUrl()
    if (nextUrl === undefined) {
      haptic("error")
      document.getElementById(urlId)?.focus()
      return
    }
    // El enlace va solo si cambió (al crear, solo si se escribió).
    const urlChanged = nextUrl !== (template?.url ?? null)
    setBusy("save")
    try {
      const res = await fetch(
        template ? `/api/recurring/${template.id}` : "/api/recurring",
        {
          method: template ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accountId: account.id,
            categoryId,
            label: label.trim(),
            direction: "debit",
            baseAmount: money.value,
            tolerancePct,
            periodicity,
            dayOfMonth: needsDay ? day : null,
            // Hoy en Chile, no el instante UTC: a las 22:00 ya es mañana y se perdía el período.
            startDate: template?.startDate ?? todayKey(),
            endDate: endDate || null,
            isActive: template?.isActive ?? true,
            sourceTransactionId: template
              ? undefined
              : preset?.sourceTransactionId,
            url: urlChanged ? nextUrl : undefined,
          }),
        }
      )
      const data = await res.json().catch(() => ({}))
      setBusy(null)
      if (!res.ok) {
        haptic("error")
        return toast.error(data.error ?? "No se pudo guardar la recurrente")
      }
      haptic("success")
      toast.success(template ? "Recurrente actualizada" : "Recurrente creada")
      onOpenChange(false)
      onSaved?.()
      router.refresh()
    } catch {
      haptic("error")
      toast.error("No se pudo guardar la recurrente")
    } finally {
      setBusy(null)
    }
  }

  // Cambio de estado de la plantilla. Cierra el modal como las demás acciones — el estado nuevo
  // se ve en la fila, que sí se refresca.
  async function patch(
    kind: Exclude<Busy, "save" | "delete" | null>,
    body: object,
    ok: string,
    fail: string
  ) {
    if (!template || saving) return
    setBusy(kind)
    try {
      const res = await fetch(`/api/recurring/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      setBusy(null)
      if (!res.ok) {
        haptic("error")
        return toast.error(data.error ?? fail)
      }
      haptic("success")
      toast.success(ok)
      setPickerOpen(false)
      onOpenChange(false)
      router.refresh()
    } catch {
      haptic("error")
      toast.error(fail)
    } finally {
      setBusy(null)
    }
  }

  // "Ya lo pagué": confirma el comprometido del período sin esperar el aviso del banco. Cuando el
  // cargo real llegue por correo, reemplaza esta marca con su monto y su fecha.
  function markPaid() {
    patch(
      "paid",
      { periodPaid: true },
      "Cobro marcado como pagado",
      "No se pudo marcar el cobro"
    )
  }

  // Deshace el "Ya lo pagué". Solo lo marcado a mano: un cargo del banco es un hecho.
  function undoPaid() {
    patch(
      "undo",
      { periodPaid: false },
      "Marca deshecha",
      "No se pudo deshacer la marca"
    )
  }

  // El cargo llegó con otra fecha y no se enganchó solo: se elige a mano entre los gastos sueltos.
  // Se carga al abrir y en cada cambio de filtro, desde el evento, sin efecto.
  async function loadCandidates(f: CandidateFilters) {
    if (!template) return
    const id = ++reqRef.current
    setCandidates(null)
    const params = new URLSearchParams({ days: String(f.days) })
    if (f.q.trim()) params.set("q", f.q.trim())
    try {
      const res = await fetch(
        `/api/recurring/${template.id}/candidates?${params}`
      )
      if (!res.ok) throw new Error()
      const data: { items: RecurringCandidateDTO[] } = await res.json()
      if (id !== reqRef.current) return
      setCandidates(data.items)
    } catch {
      if (id !== reqRef.current) return
      setCandidates("error")
    }
  }

  function openPicker() {
    setPickerOpen(true)
    loadCandidates(filters)
  }

  // El texto y los días escritos esperan 300 ms a que se deje de escribir, como el buscador de
  // movimientos; los chips recargan al tiro. Cualquier cambio cancela la espera pendiente.
  function changeFilters(next: CandidateFilters, debounce = false) {
    const typing = debounce || next.q !== filters.q
    setFilters(next)
    clearTimeout(typingRef.current)
    if (typing) typingRef.current = setTimeout(() => loadCandidates(next), 300)
    else loadCandidates(next)
  }

  // En error, patch no cierra nada: la lista sigue abierta para elegir otro.
  function pickTransaction(tx: RecurringCandidateDTO) {
    patch(
      "pick",
      {
        paidWithTransactionId: tx.id,
        confirmDifferentDescription: tx.requiresConfirmation,
      },
      "Cobro vinculado al movimiento",
      "No se pudo vincular el movimiento"
    )
  }

  // Pausar es lo excepcional: vive acá y no en la fila, donde su botón le comía el ancho al
  // nombre en móvil. Terminada no se reanuda: hay que correr su fecha de fin.
  function toggleActive() {
    if (!template) return
    patch(
      "toggle",
      { isActive: !template.isActive },
      template.isActive ? "Recurrente pausada" : "Recurrente reanudada",
      "No se pudo cambiar el estado"
    )
  }

  async function remove() {
    if (!template || saving) return
    setBusy("delete")
    try {
      const res = await fetch(`/api/recurring/${template.id}`, {
        method: "DELETE",
      })
      setBusy(null)
      if (!res.ok) {
        haptic("error")
        return toast.error("No se pudo eliminar la recurrente")
      }
      haptic("success")
      toast.success("Recurrente eliminada")
      onOpenChange(false)
      router.refresh()
    } catch {
      haptic("error")
      toast.error("No se pudo eliminar la recurrente")
    } finally {
      setBusy(null)
    }
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title={template ? "Editar recurrente" : "Nueva recurrente"}
      hero={
        template
          ? {
              label: template.label,
              amount: formatMoney(template.baseAmount, template.currency as CurrencyCode),
              note: template.hasEnded
                ? "Finalizada"
                : !template.isActive
                  ? "Pausada: no se descuenta de tu plan"
                  : template.possiblePayment
                    ? "Revisa el pago con otra descripción antes de confirmar."
                    : periodNote ??
                      (template.currentPeriodPaid
                        ? "Pagado este período"
                        : "Cobro pendiente este período"),
              children: template.isActive &&
                !template.hasEnded &&
                (!template.currentPeriodPaid || template.currentPeriodPaidManually) && (
                  <div className="flex flex-wrap gap-2">
                    {!template.currentPeriodPaid && (
                      <Button
                        type="button"
                        className="min-h-11"
                        onClick={markPaid}
                        disabled={saving}
                        aria-busy={busy === "paid" || undefined}
                      >
                        Ya lo pagué
                        {busy === "paid" && <BusySpinner />}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11"
                      onClick={openPicker}
                      disabled={saving}
                      aria-busy={busy === "pick" || undefined}
                    >
                      {template.possiblePayment ? "Revisar posible pago" : "Elegir movimiento"}
                      {busy === "pick" && <BusySpinner />}
                    </Button>
                  </div>
                ),
            }
          : undefined
      }
      cancel={
        accounts.length === 0
          ? undefined
          : {
              label: "Cancelar",
              disabled: saving,
              onClick: () => onOpenChange(false),
            }
      }
      primary={
        accounts.length === 0
          ? undefined
          : {
              label: template ? "Guardar" : "Crear recurrente",
              form: formId,
              busy: busy === "save",
              disabled: !canSave,
            }
      }
    >
      {accounts.length === 0 ? (
        <p className="text-callout text-ink-2">
          Conecta una cuenta para crear una recurrente.
        </p>
      ) : (
        <div className="flex flex-col gap-6">
          {template?.url && (
            <a
              href={template.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-11 max-w-full min-w-0 items-center gap-1 self-start text-callout font-semibold text-primary hover:underline"
            >
              <span className="truncate">Abrir {linkHost(template.url)}</span>
              <ArrowUpRight aria-hidden className="size-4 shrink-0" />
              <span className="sr-only">(se abre en otra pestaña)</span>
            </a>
          )}

          <form
            id={formId}
            // Sin validación nativa: type="url" rechazaría «www.enel.cl», que el esquema completa.
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
            className="flex flex-col gap-5"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <FinanceField
                id={`${formId}-name`}
                label="Nombre"
                required
                hint={
                  <span className="flex items-center gap-1.5">
                    <CategoryIcon
                      icon={inheritedCategory?.icon ?? null}
                      size={16}
                      color={inheritedCategory?.color ?? undefined}
                    />
                    <span className="truncate">
                      <span className="sr-only">
                        Categoría del movimiento:{" "}
                      </span>
                      {inheritedCategory?.name ?? "Sin categoría"}
                    </span>
                  </span>
                }
              >
                <Input
                  id={`${formId}-name`}
                  required
                  placeholder="Ej. Arriendo"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  aria-describedby={`${formId}-name-hint`}
                />
              </FinanceField>
              <FinanceField
                id={`${formId}-account`}
                label="Cuenta del cargo"
                required
              >
                <Select
                  value={account?.id}
                  onValueChange={setAccountId}
                  required
                >
                  <SelectTrigger
                    id={`${formId}-account`}
                    className="w-full min-w-0 [&_[data-slot=select-value]]:truncate"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent
                    position="popper"
                    className="w-(--radix-select-trigger-width)"
                  >
                    {accounts.map((a) => (
                      <SelectItem
                        key={a.id}
                        value={a.id}
                        className="min-h-11 wrap-anywhere"
                      >
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FinanceField>
            </div>

            <FinanceField
              id={`${formId}-amount`}
              label={`Monto base (${currency})`}
              required
            >
              <Input
                id={`${formId}-amount`}
                required
                inputMode="numeric"
                placeholder="0"
                value={money.display}
                onChange={(e) => money.onChange(e.target.value)}
                className="h-12 text-screen-title font-semibold"
              />
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-callout">
                <span className="text-ink-2">
                  Rango de cobro {invalidTolerance ? "" : `±${tolerancePct}%`}
                </span>
                {!invalidTolerance && (
                  <span className="font-semibold">
                    {formatMoney(min.toMajor(), currency)} –{" "}
                    {formatMoney(max.toMajor(), currency)}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <Slider
                  min={0}
                  max={50}
                  step={5}
                  value={[sliderValue]}
                  onValueChange={([v]) => {
                    if (v === tolerancePct && customTolerance === null) return
                    haptic("light")
                    setCustomTolerance(null)
                    setTolerancePct(v)
                  }}
                  className="min-w-0 flex-1"
                  aria-label="Tolerancia rápida del monto (0 a 50%)"
                  aria-valuetext={`${sliderValue} por ciento`}
                />
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-11"
                  aria-expanded={customTolerance !== null}
                  aria-controls={customToleranceId}
                  onClick={() =>
                    setCustomTolerance(
                      customTolerance === null ? String(tolerancePct) : null
                    )
                  }
                >
                  Ajustar %
                </Button>
              </div>
              <div id={customToleranceId} hidden={customTolerance === null}>
                {customTolerance !== null && (
                  <FinanceField
                    id={`${customToleranceId}-input`}
                    label="Tolerancia personalizada (%)"
                    error={
                      invalidTolerance
                        ? "Usa un entero entre 0 y 100."
                        : undefined
                    }
                  >
                    <Input
                      id={`${customToleranceId}-input`}
                      inputMode="numeric"
                      value={customTolerance}
                      onChange={(e) => changeCustomTolerance(e.target.value)}
                      aria-invalid={invalidTolerance}
                      aria-describedby={
                        invalidTolerance
                          ? `${customToleranceId}-input-error`
                          : undefined
                      }
                      className="max-w-32"
                    />
                  </FinanceField>
                )}
              </div>
            </FinanceField>

            <ModalSection plain title="Frecuencia">
              <Segmented
                value={periodicity}
                options={PERIODICITIES}
                className="[&_[role=radio]]:px-1"
                onChange={(v) => {
                  haptic("light")
                  setPeriodicity(v)
                }}
                label="Frecuencia"
              />
              {needsDay && (
                <FinanceField
                  id={`${formId}-day`}
                  label="Día de cobro"
                  required
                  hint="Si el día no existe, se usa el último del mes."
                >
                  <DayOfMonthPicker
                    id={`${formId}-day`}
                    value={day}
                    onChange={setDay}
                    aria-describedby={`${formId}-day-hint`}
                  />
                </FinanceField>
              )}
              {withEnd ? (
                <FinanceField id={`${formId}-end`} label="Fecha de término">
                  <DatePicker
                    id={`${formId}-end`}
                    value={endDate}
                    onChange={setEndDate}
                    placeholder="Fecha de término"
                    fromDate={(
                      template?.startDate ?? new Date().toISOString()
                    ).slice(0, 10)}
                  />
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="min-h-11 self-start"
                    onClick={() => {
                      setWithEnd(false)
                      setEndDate("")
                    }}
                  >
                    Sin término
                  </Button>
                </FinanceField>
              ) : (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="min-h-11 self-start"
                  onClick={() => setWithEnd(true)}
                >
                  Definir fecha de término
                </Button>
              )}
            </ModalSection>

            <FinanceField
              id={urlId}
              label="Enlace de pago (opcional)"
              error={urlError ?? undefined}
            >
              <Input
                id={urlId}
                type="url"
                inputMode="url"
                autoComplete="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={RECURRING_URL_MAX}
                placeholder="www.enel.cl"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value)
                  if (urlError) setUrlError(null)
                }}
                // Al salir queda a la vista el enlace detectado («Paga en enel.cl» → https://enel.cl).
                onBlur={() => {
                  if (!url.trim()) return
                  const next = parseUrl()
                  if (next) setUrl(next)
                }}
                aria-invalid={!!urlError || undefined}
                aria-describedby={urlError ? `${urlId}-error` : undefined}
              />
            </FinanceField>
          </form>

          {/* Lo excepcional, como filas de texto bajo el formulario y lejos de Guardar: pausar y
              deshacer la marca manual del período. Eliminar va solo, en rojo y con confirmación. */}
          {template &&
            (!template.hasEnded ||
              (template.isActive && template.currentPeriodPaidManually)) && (
              <ModalSection plain className="gap-0">
                {!template.hasEnded && (
                  <button
                    type="button"
                    onClick={toggleActive}
                    disabled={saving}
                    aria-busy={busy === "toggle" || undefined}
                    className={cn(
                      modalActionRow,
                      "justify-between px-0 text-callout font-semibold"
                    )}
                  >
                    {template.isActive
                      ? "Pausar recurrente"
                      : "Reanudar recurrente"}
                    {busy === "toggle" && <BusySpinner />}
                  </button>
                )}
                {template.isActive &&
                  !template.hasEnded &&
                  template.currentPeriodPaidManually && (
                    <button
                      type="button"
                      onClick={undoPaid}
                      disabled={saving}
                      aria-busy={busy === "undo" || undefined}
                      className={cn(
                        modalActionRow,
                        "justify-between px-0 text-callout font-semibold"
                      )}
                    >
                      Deshacer «Ya lo pagué»
                      {busy === "undo" && <BusySpinner />}
                    </button>
                  )}
              </ModalSection>
            )}
          {template && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <ModalDangerRow
                  disabled={saving}
                  aria-busy={busy === "delete" || undefined}
                >
                  Eliminar recurrente
                  {busy === "delete" && <BusySpinner />}
                </ModalDangerRow>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>¿Eliminar la recurrencia?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Se conservan los movimientos. Esto no cancela el cobro con
                    el proveedor.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel type="button">Cancelar</AlertDialogCancel>
                  <AlertDialogAction
                    type="button"
                    onClick={remove}
                    variant="destructive"
                  >
                    Eliminar
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}

          {template && (
            <RecurringLinkPicker
              template={template}
              open={pickerOpen}
              onOpenChange={setPickerOpen}
              items={candidates}
              filters={filters}
              onFiltersChange={changeFilters}
              busy={busy === "pick"}
              onPick={pickTransaction}
              onRetry={() => loadCandidates(filters)}
            />
          )}
        </div>
      )}
    </ResponsiveModal>
  )
}

// Indicador de actividad de una fila mientras escribe; quieto con «reducir movimiento».
function BusySpinner() {
  return (
    <Loader
      aria-hidden
      className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
    />
  )
}
