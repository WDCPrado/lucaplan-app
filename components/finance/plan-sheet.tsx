"use client"

import type { ReactNode } from "react"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ChevronDown, ChevronRight, Plus } from "lucide-react"
import { toast } from "sonner"

import {
  ModalActions,
  ModalSection,
  ResponsiveModal,
} from "@/components/ui/responsive-modal"
import { Slider } from "@/components/ui/slider"
import { categoryLimitSchema } from "@/lib/finance-form-schemas"
import { MoneyFormInput, financeResponseError } from "./finance-form-field"
import { haptic } from "@/lib/haptics"
import { CategoryIcon } from "./category-icons"
import { IconTile, ProgressBar } from "./blocks"
import {
  formatCLP,
  formatMoney,
  monthName,
} from "@/lib/finance-format"
import { planTotal, previousMonthLabel, shouldSuggest } from "@/lib/plan-total"
import type { PeriodMode } from "@/arch/shared/billing-cycle"
import { ClosingPicker, PeriodModeControl } from "./month-status"
import type {
  BudgetViewDTO,
  CategoryDTO,
  TransactionDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"
import { IncomeProgress, SourceStatus } from "./income-sources/income-progress"
import { IncomeSourceModal } from "./income-sources/income-source-modal"
import { listIncomeSources, type IncomeSourceDTO } from "./income-sources/http"

/**
 * Plan del mes: de dónde viene la plata (ingresos) y cuánta se puede gastar (presupuesto).
 * Vive en una superficie propia porque son DECISIONES que se toman de vez en cuando, mientras que
 * el dashboard responde la pregunta diaria ("¿cuánto me queda?"). El resumen de arriba es el
 * resultado de lo que se configura acá.
 */
export function PlanSheet({
  children,
  closed,
  planSummary,
  open,
  onOpenChange,
  period,
  cycleRange,
  mode,
  closing,
  globalLimit,
  globalLimitFollowsIncome,
  incomeCategories,
  expenseCategories,
  activeIncomeTotal,
  incomeProgress,
  transactions,
  previousMonthDebt,
  onEditBudget,
  onOpenIncomeCategory,
  onNewIncomeCategory,
}: {
  children?: ReactNode
  closed: boolean
  planSummary: ReactNode
  open: boolean
  onOpenChange: (o: boolean) => void
  period: { year: number; month: number; mode: PeriodMode }
  cycleRange?: { start: string; end: string }
  mode: PeriodMode // modo guardado del período: mes calendario o ciclo de la tarjeta
  closing?: { date: string; estimated: boolean; estimate?: string }
  globalLimit: number | null
  globalLimitFollowsIncome: boolean // el tope sigue solo al ingreso del plan (no fijado a mano)
  incomeCategories: CategoryDTO[]
  expenseCategories: CategoryDTO[]
  activeIncomeTotal: number
  incomeProgress?: BudgetViewDTO["incomeProgress"]
  // Movimientos del período: separan de cada categoría lo que ya cuenta bajo un programado.
  transactions: TransactionDTO[]
  // Gastos realizados que superaron los ingresos del período anterior, resueltos en el servidor.
  previousMonthDebt: number
  onEditBudget: () => void
  onOpenIncomeCategory: (category: CategoryDTO) => void
  onNewIncomeCategory: () => void
}) {
  const router = useRouter()
  const [applying, setApplying] = useState(false)
  const [editingSource, setEditingSource] = useState<IncomeSourceDTO | "new" | null>(null)
  const [drafts, setDrafts] = useState<Record<string, number>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [activeId, setActiveId] = useState<string | null>(null)
  const [savingLimits, setSavingLimits] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  if (!open && Object.keys(drafts).length > 0) setDrafts({})
  if (!open && Object.keys(errors).length > 0) setErrors({})
  const scope = `${mode}-${period.year}-${period.month}`
  const [draftScope, setDraftScope] = useState(scope)
  if (draftScope !== scope) {
    setDraftScope(scope)
    setDrafts({})
    setErrors({})
  }
  const draftOf = (c: CategoryDTO) => drafts[c.id] ?? c.limit
  const changed = expenseCategories.filter((c) => draftOf(c) !== c.limit)
  const assigned = expenseCategories.reduce((sum, c) => sum + draftOf(c), 0)
  const left = globalLimit === null ? null : globalLimit - assigned
  // El total a repartir y la decisión de ofrecerlo viven en `lib/plan-total.ts`: son el mismo
  // número visto tres veces (lo que se muestra, lo que habilita el botón y lo que se POSTea), y
  // acá dentro no habría cómo fijarlos con tests.
  // (Con `globalLimit === null` la deuda es 0 por construcción: el límite global hereda por
  // carry-forward, así que un mes sin límite implica que tampoco lo hubo antes.)
  const toAllocate = planTotal(activeIncomeTotal, previousMonthDebt)
  // Un tope que sigue al ingreso se recalcula solo; uno fijado a mano ofrece volver a seguirlo
  // (`followIncome`), aunque ya calce con el total.
  const suggest = shouldSuggest(toAllocate, globalLimit, globalLimitFollowsIncome)
  const income = useIncomeSources(open, period, transactions)
  // Abonos que el plan ya cuenta bajo un programado: «Otros ingresos» muestra el resto de cada
  // categoría, así Programados + Otros = Total. `c.used` viene en CLP (USD convertido).
  const counted = new Set(income.sources.flatMap((s) => s.period.credits.map((c) => c.id)))
  const countedByCategory = new Map<string, number>()
  for (const t of transactions)
    if (counted.has(t.id) && t.categoryId)
      countedByCategory.set(
        t.categoryId,
        (countedByCategory.get(t.categoryId) ?? 0) + (t.amountClp ?? t.amount)
      )
  const previousPeriod = mode === "card_cycle" ? "el ciclo anterior" : previousMonthLabel(period.year, period.month)
  const periodNoun = mode === "card_cycle" ? "ciclo" : "mes"

  async function applySuggested() {
    if (applying) return
    setApplying(true)
    try {
      const res = await fetch(`/api/budgets?mode=${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...period, globalLimit: toAllocate, followIncome: true }),
      })
      if (!res.ok)
        throw new Error(
          await financeResponseError(
            res,
            "No se pudo actualizar el tope de gasto."
          )
        )
      haptic("success")
      toast.success("Tope de gasto actualizado")
      router.refresh()
    } catch (error) {
      haptic("error")
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo actualizar el tope de gasto."
      )
    } finally {
      setApplying(false)
    }
  }

  async function saveLimits() {
    if (savingLimits || refreshing || changed.length === 0) return
    setSavingLimits(true)
    const failed: Record<string, string> = {}
    for (const category of changed) {
      const parsed = categoryLimitSchema.safeParse({
        categoryId: category.id,
        ...period,
        limit: draftOf(category),
      })
      if (!parsed.success) {
        failed[category.id] = parsed.error.issues[0]?.message ?? "Revisa este tope."
        continue
      }
      try {
        const response = await fetch(`/api/category-limits?mode=${period.mode}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        })
        if (!response.ok)
          failed[category.id] = await financeResponseError(
            response,
            `No se pudo guardar el tope de ${category.name}.`
          )
      } catch {
        failed[category.id] = `No se pudo guardar el tope de ${category.name}.`
      }
    }
    setSavingLimits(false)
    setErrors(failed)
    const missed = changed.filter((c) => failed[c.id])
    const saved = changed.length - missed.length
    if (missed.length > 0) toast.error(`No se guardó el tope de ${missed.map((c) => c.name).join(", ")}`)
    haptic(saved === changed.length ? "success" : "error")
    if (saved > 0) {
      toast.success(saved === 1 ? "Tope guardado" : `${saved} topes guardados`)
      startRefresh(() => router.refresh())
    }
  }

  // El rango del período va junto a «Período», no en el título: el título queda corto como en
  // los demás modales y el rango se lee donde se decide.
  const shortDay = (iso: string) =>
    `${iso.slice(8, 10)} ${monthName(Number(iso.slice(5, 7))).slice(0, 3).toLowerCase()}`
  const rangeLabel = cycleRange
    ? `${shortDay(cycleRange.start)} – ${shortDay(cycleRange.end)}`
    : monthName(period.month)
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => {
        if (!next) setDrafts({})
        onOpenChange(next)
      }}
      title="Ajustar plan"
      hero={
        left === null
          ? { label: "Repartiste", amount: formatCLP(assigned), note: `Aún no defines el tope del ${periodNoun}` }
          : {
              label: left < 0 ? "Repartiste de más" : left === 0 ? "Todo repartido" : "Por repartir",
              amount: formatCLP(Math.abs(left)),
              tone: left < 0 ? "alert" : "remaining",
              note: `Repartiste ${formatCLP(assigned)} de ${formatCLP(globalLimit ?? 0)}`,
              children: (
                <ProgressBar spending value={assigned} max={globalLimit ?? 0} label="Repartido del tope de gasto" />
              ),
            }
      }
    >
      <div className="flex min-w-0 flex-col gap-7">
        {closed && <section>{planSummary}</section>}
        {expenseCategories.length > 0 && (
          <section>
            <h3 className="text-title font-semibold">Topes por categoría</h3>
            <form
              id="plan-limits"
              noValidate
              onSubmit={(event) => {
                event.preventDefault()
                void saveLimits()
              }}
            >
              <ul className="mt-1">
                {expenseCategories.map((c) => (
                  <LimitRow
                    key={c.id}
                    category={c}
                    value={draftOf(c)}
                    error={errors[c.id]}
                    active={activeId === c.id}
                    disabled={savingLimits}
                    onFocus={() => setActiveId(c.id)}
                    onChange={(value) => {
                      setDrafts((d) => ({ ...d, [c.id]: value }))
                      setErrors((current) =>
                        Object.fromEntries(Object.entries(current).filter(([id]) => id !== c.id))
                      )
                    }}
                  />
                ))}
              </ul>
            </form>
          </section>
        )}
        <ModalSection
          title={`Tope de gasto del ${periodNoun}`}
          footer={
            previousMonthDebt > 0 && (
              <p>
                En {previousPeriod}, los gastos superaron los ingresos en{" "}
                <span className="tabular font-semibold text-foreground">
                  {formatMoney(previousMonthDebt, "CLP")}
                </span>.{" "}
                {toAllocate > 0 ? (
                  <>
                    Quedan{" "}
                    <span className="tabular font-semibold text-foreground">
                      {formatMoney(toAllocate, "CLP")}
                    </span>{" "}
                    para repartir este {periodNoun}.
                  </>
                ) : (
                  <>
                    No queda ingreso por repartir este {periodNoun}.
                  </>
                )}
              </p>
            )
          }
        >
          {globalLimit === null ? (
            <button
              type="button"
              onClick={onEditBudget}
              className="press flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 text-left text-ink-2"
            >
              <span className="min-w-0">
                <span className="block text-body text-primary">
                  Definir presupuesto del {periodNoun}
                </span>
                <span className="block text-caption text-ink-3">
                  Fija un límite global para repartir entre categorías
                </span>
              </span>
              <Plus className="size-5 shrink-0 text-primary" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onEditBudget}
              aria-label={`Editar presupuesto del ${periodNoun}`}
              className="press flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-title font-semibold whitespace-nowrap">
                  {formatCLP(globalLimit)}
                </span>
                <span className="mt-0.5 block text-caption text-ink-3">
                  {globalLimitFollowsIncome ? "Sigue a tus ingresos" : "Fijado por ti"}
                </span>
              </span>
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-ink-3"
              />
            </button>
          )}
          {suggest && (
            <button
             
              type="button"
              onClick={applySuggested}
              disabled={applying}
              className="press min-h-11 px-4 text-left text-callout font-semibold text-primary disabled:opacity-45"
            >
              {applying ? "Actualizando…" : `Volver a seguir tus ingresos (${formatCLP(toAllocate)})`}
            </button>
          )}
        </ModalSection>

        <details className="group/income min-w-0">
          <summary className="press -mx-3 flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-lg px-3 hover:bg-secondary [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1">
              <span className="block text-title font-semibold">Ingresos del plan</span>
              {!closed && incomeProgress && incomeProgress.pending > 0 && (
                <span className="block text-caption text-ink-2">
                  Faltan {formatCLP(incomeProgress.pending)} por recibir
                </span>
              )}
              {income.error && (
                <span role="alert" className="block text-caption text-destructive">
                  {income.error}
                </span>
              )}
            </span>
            <span className="text-title font-semibold whitespace-nowrap">{formatCLP(activeIncomeTotal)}</span>
            <ChevronDown aria-hidden className="size-5 shrink-0 text-ink-3 transition-transform group-open/income:rotate-180 motion-reduce:transition-none" />
          </summary>
          <div className="flex flex-col gap-6 pt-3">
            {!closed && incomeProgress && <IncomeProgress progress={incomeProgress} closed={closed} />}
        <ModalSection
          title="Ingresos programados"
          footer={
            income.sources.length === 0 && !income.error
              ? "Agrega lo que esperas recibir cada mes, como tu sueldo."
              : undefined
          }
        >
          {income.error && (
            <div className="flex min-h-11 flex-wrap items-center gap-x-3 pr-1 pl-4 text-callout text-destructive">
              <span className="min-w-0 flex-1 py-2">{income.error}</span>
              <button
                type="button"
                onClick={income.reload}
                className="press min-h-11 px-3 font-semibold text-primary"
              >
                Reintentar
              </button>
            </div>
          )}
          {income.sources.map((s) => (
            <button
              type="button"
              key={s.id}
              onClick={() => setEditingSource(s)}
              className="press flex min-h-11 w-full min-w-0 items-center gap-3 py-2 pr-3 pl-4 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{s.name}</span>
                <span className="flex flex-wrap gap-x-3 text-caption text-ink-3">
                  <span>Día {s.dayOfMonth}</span>
                  {s.period.status === "none" && <span>Base {formatMoney(s.amount, s.currency)}</span>}
                  {s.endsOn && <span>Hasta {shortDay(s.endsOn.slice(0, 10))}</span>}
                </span>
                <SourceStatus period={s.period} currency={s.currency} closed={closed} />
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => setEditingSource("new")}
            className="press flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-primary"
          >
            <Plus className="size-5 shrink-0" aria-hidden="true" />
            <span className="text-body">Ingreso programado</span>
          </button>
        </ModalSection>

        <ModalSection
          title="Otros ingresos"
          footer={
            incomeCategories.length > 0
              ? "Abre un abono para marcar un reembolso o asociarlo a un ingreso."
              : undefined
          }
        >
          {incomeCategories.map((c) => (
            <button
              type="button"
              key={c.id}
              onClick={() => onOpenIncomeCategory(c)}
              className="press flex min-h-11 w-full min-w-0 items-center gap-3 py-2 pr-3 pl-4 text-left"
            >
              <IconTile color={c.color ?? undefined}>
                <CategoryIcon icon={c.icon} size={18} />
              </IconTile>
              <span className="min-w-0 flex-1 text-callout font-semibold wrap-anywhere">
                {c.name}
              </span>
              <span className="shrink-0 font-semibold whitespace-nowrap">
                {formatCLP(Math.max(0, c.used - (countedByCategory.get(c.id) ?? 0)))}
              </span>
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-ink-3"
              />
            </button>
          ))}
          <button
            type="button"
            onClick={onNewIncomeCategory}
            className="press flex min-h-11 w-full items-center gap-3 py-2 pr-3 pl-4 text-left text-primary"
          >
            <span className="grid size-9 shrink-0 place-items-center">
              <Plus className="size-5" aria-hidden="true" />
            </span>
            <span className="text-body">Nueva categoría de ingreso</span>
          </button>
        </ModalSection>

            {income.sources.some((s) => s.currency === "USD") && (
              <p className="text-caption text-ink-3">
                Los ingresos en dólares se planifican aparte y no suman a este total.
              </p>
            )}
          </div>
        </details>
        <section>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h3 className="text-title font-semibold">Período</h3>
            <span className="text-callout whitespace-nowrap text-ink-2">
              {rangeLabel}
            </span>
          </div>
          <PeriodModeControl mode={mode} />
          {closing && mode === "card_cycle" && (
            <div className="mt-6">
              <ClosingPicker
                period={period}
                closing={closing}
              />
            </div>
          )}
        </section>
      </div>
      {changed.length > 0 && (
        <ModalActions
          cancel={{
            label: "Descartar",
            disabled: savingLimits || refreshing,
            onClick: () => {
              setDrafts({})
              setErrors({})
            },
          }}
          primary={{
            label: changed.length === 1 ? "Guardar tope" : `Guardar ${changed.length} topes`,
            busy: savingLimits || refreshing,
            form: "plan-limits",
          }}
        />
      )}
      <IncomeSourceModal
        open={editingSource !== null}
        onOpenChange={(o) => !o && setEditingSource(null)}
        source={editingSource === "new" ? null : editingSource}
        incomeCategories={incomeCategories}
        onSaved={() => {
          income.reload()
          router.refresh()
        }}
      />
      {children}
    </ResponsiveModal>
  )
}

// Al vincular un abono pueden cambiar los programados sin que cambie el total del plan.
function useIncomeSources(
  open: boolean,
  period: { year: number; month: number },
  transactions: TransactionDTO[]
) {
  const [sources, setSources] = useState<IncomeSourceDTO[]>([])
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const { year, month } = period
  // Efecto genuino: leer de la API mientras la hoja está abierta.
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    listIncomeSources({ year, month }, controller.signal)
      .then((s) => {
        setError(null)
        setSources(s)
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "No se pudieron cargar los ingresos programados.")
      })
    return () => controller.abort()
  }, [open, year, month, transactions, version])
  return { sources, error, reload: () => setVersion((v) => v + 1) }
}

const SLIDER_STEP = 5000

function LimitRow({
  category,
  value,
  error,
  active,
  disabled,
  onFocus,
  onChange,
}: {
  category: CategoryDTO
  value: number
  error?: string
  active: boolean
  disabled: boolean
  onFocus: () => void
  onChange: (value: number) => void
}) {
  const fieldId = `limit-${category.id}`
  const max = Math.max(200000, Math.ceil((category.limit * 2) / SLIDER_STEP) * SLIDER_STEP)
  return (
    <li className="py-1.5">
      <div className="flex items-center gap-3">
        <IconTile color={category.color ?? undefined}>
          <CategoryIcon icon={category.icon} size={18} />
        </IconTile>
        <label htmlFor={fieldId} className="min-w-0 flex-1">
          <span className="block font-semibold wrap-anywhere">{category.name}</span>
          <span className="block text-caption text-ink-2">Gastado {formatCLP(category.used)}</span>
        </label>
        <MoneyFormInput
          allowNegative
          id={fieldId}
          value={value}
          onValueChange={onChange}
          onFocus={onFocus}
          disabled={disabled}
          aria-invalid={!!error}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          placeholder="0"
          className="w-32 text-right font-semibold tabular-nums sm:w-36"
        />
      </div>
      {active && (
        <Slider
          aria-label={`Tope de ${category.name}`}
          className="mt-2 mb-1"
          min={0}
          max={max}
          step={SLIDER_STEP}
          value={[Math.min(max, Math.max(0, value))]}
          onValueChange={([next]) => onChange(next)}
          disabled={disabled}
        />
      )}
      {error && (
        <p id={`${fieldId}-error`} role="alert" className="mt-1 text-callout text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}
