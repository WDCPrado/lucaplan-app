"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight, Plus, Wallet } from "lucide-react"
import { es } from "date-fns/locale"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Calendar } from "@/components/ui/calendar"
import { ResponsivePopover } from "@/components/ui/responsive-modal"
import { haptic } from "@/lib/haptics"
import { AppShell } from "./app-shell"
import { MonthNav } from "./month-nav"
import { MonthStatus } from "./month-status"
import { ReviewSection } from "./review-section"
import { PlanSheet } from "./plan-sheet"
import { AccountRow } from "./account-card"
import { MovementRow } from "./movement-row"
import { SpendPaceChart } from "./spend-pace-chart"
import { CategoryIcon } from "./category-icons"
import {
  Chevron,
  IconTile,
  ListRow,
  ProgressBar,
  SectionAction,
  SectionCard,
  statusTone,
} from "./blocks"
import { CategoryModal } from "./category-modal"
import { BudgetLimitModal } from "./budget-limit-modal"
import { CategoryDetailSheet } from "./category-detail-sheet"
import { AccountInfoModal } from "./account-info-modal"
import { LiquidityDetailModal } from "./liquidity-detail-modal"
import { SyncBancoChileButton } from "./sync-bancochile-button"
import { TransactionModal } from "./transaction-modal"
import { OnboardingFlow } from "./onboarding/onboarding-flow"
import type { OnboardingStatus } from "@/lib/onboarding-schemas"
import {
  formatCLP,
  formatDateHeader,
  formatLongDate,
  formatShortDateHeader,
  fromYmd,
  ymd,
  todayKey,
} from "@/lib/finance-format"
import { dateOf, daysLeftIn } from "@/lib/day-spend"
import {
  daysOf,
  type PeriodMode,
  type PeriodRange,
} from "@/arch/shared/billing-cycle"
import type {
  AccountDTO,
  BudgetViewDTO,
  CategoryDTO,
  MonthlySummaryDTO,
  TransactionDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

// Filas a la vista en Categorías y Movimientos antes de «Ver más».
const VISIBLE_ROWS = 5

const resetDayFormat = new Intl.DateTimeFormat("es-CL", {
  weekday: "long",
  timeZone: "UTC",
})

export type CycleProps = {
  mode: PeriodMode
  range: PeriodRange // del mes en pantalla
  closing: { date: string; estimated: boolean; estimate?: string } // cierre del mes en pantalla
  current: { year: number; month: number } // mes en curso según el modo
}

type Props = {
  period: { year: number; month: number; mode: "calendar" | "card_cycle" }
  // Modo del período y rango del mes en pantalla: calendario (1 → fin de mes) o ciclo de la tarjeta.
  cycle: CycleProps
  summary: MonthlySummaryDTO
  accounts: AccountDTO[]
  budget: BudgetViewDTO
  transactions: TransactionDTO[]
  // Abonos de ingreso del período (lo que llegó al banco): la sección Ingresos del plan.
  // Déficit de gastos frente a ingresos del período ANTERIOR, descontado del total a repartir.
  // Llega resuelta del servidor; el front no la recalcula. 0 = el mes pasado cerró en regla.
  previousMonthDebt: number
  outlookResult: string | null
  outlookReason: string | null
  // Estado del onboarding (GET /api/onboarding, resuelto en el servidor): sin terminar ⇒ pantalla completa.
  onboardingStatus: OnboardingStatus
  // `?tx=<id>` de la notificación de movimiento, ya resuelto en el servidor (aunque sea de otro
  // período): abre ese modal al entrar.
  openTx: TransactionDTO | null
}

// Inicio: AppShell (sidebar + topbar + barra inferior) con el mes convertido en una decisión
// (cuánto queda), la curva de gasto contra el ritmo, el ritmo por categoría y los movimientos del
// día elegido (con su selector de día); las
// cuentas al final. La búsqueda es global y vive en el marco (AppFrame). Las mutaciones van por la API + router.refresh() dentro de cada superficie.
export function Dashboard({
  period,
  cycle,
  summary,
  accounts,
  budget,
  transactions,
  previousMonthDebt,
  outlookResult,
  outlookReason,
  openTx,
  onboardingStatus,
}: Props) {
  const router = useRouter()
  // Cuenta sin onboarding terminado: pantalla completa. El retorno de Microsoft (?outlook=setup)
  // lo retoma en el paso del banco; con el onboarding ya terminado, ese retorno va al modal del banco.
  const [onboarding, setOnboarding] = useState(!onboardingStatus.completed)
  const [liquidityOpen, setLiquidityOpen] = useState(false)
  const [detail, setDetail] = useState<CategoryDTO | null>(null)
  const [detailTx, setDetailTx] = useState<TransactionDTO | null>(openTx)
  // Tocar otra notificación con la app ya abierta navega a `?tx=<otro>` sin remontar: se ajusta el
  // estado en render (patrón de React para props que cambian) en vez de un useEffect.
  const openTxId = openTx?.id ?? null
  const [linkedTxId, setLinkedTxId] = useState(openTxId)
  if (openTxId !== linkedTxId) {
    setLinkedTxId(openTxId)
    setDetailTx(openTx)
  }
  const [editCat, setEditCat] = useState<CategoryDTO | null | undefined>(
    undefined
  ) // undefined=cerrado, null=crear
  // Tipo fijo al crear categoría: el "+ Categoría" del header fija gasto; el plan, ingreso.
  const [newCatType, setNewCatType] = useState<"income" | "expense" | null>(
    null
  )
  // Solo el id: la cuenta se deriva de `accounts` para que «Conciliada hasta» se refresque.
  const [infoAccountId, setInfoAccountId] = useState<string | null>(null)
  const infoAccount = accounts.find((a) => a.id === infoAccountId) ?? null
  const [budgetLimitOpen, setBudgetLimitOpen] = useState(false)
  // Plan del mes (ingresos + presupuesto): decisiones ocasionales, fuera del flujo diario.
  const [planOpen, setPlanOpen] = useState(false)

  // "Mes en curso" según el modo (en modo tarjeta, el 28/09 ya es octubre) y el calendario del
  // usuario, no el de UTC (ver APP_TZ). Lo resuelve el servidor en `cycle.current`.
  const today = todayKey()
  const isCurrentMonth =
    period.year === cycle.current.year && period.month === cycle.current.month
  // Días que faltan del rango (hoy incluido): el divisor del ritmo diario por categoría. Se
  // anuncia una sola vez en la cabecera del grupo — es un dato del mes, no de cada categoría.
  const daysLeft = isCurrentMonth ? daysLeftIn(cycle.range, today) : 0
  // Un día por fecha del rango: en modo tarjeta cruza dos meses (23 sep – 22 oct).
  const days = daysOf(cycle.range)
  const lastDay = days[days.length - 1]
  // Día que se lista: hoy en el mes en curso; en otro mes, el último con movimientos. Al cambiar
  // de mes (o de rango) se vuelve al default ajustando el estado en render (mismo patrón que
  // `openTxId`).
  const periodKey = `${cycle.range.start}_${cycle.range.end}`
  const todayInRange = isCurrentMonth && days.includes(today)
  const defaultDay = todayInRange
    ? today
    : (transactions.map(dateOf).sort().at(-1) ?? lastDay)
  const [dayState, setDayState] = useState({ key: periodKey, day: defaultDay })
  if (dayState.key !== periodKey)
    setDayState({ key: periodKey, day: defaultDay })
  const selectedDay = dayState.day
  const dayTransactions = transactions.filter((t) => dateOf(t) === selectedDay)
  // Tocar el arco de un movimiento abre el detalle de SU categoría (no el movimiento).
  const openCategory = (id: string) => {
    const cat = budget.categories.find((c) => c.id === id)
    if (cat) setDetail(cat)
  }
  const dayIso = `${selectedDay}T00:00:00.000Z`
  // Selector de día de los movimientos: dentro del período y, en el mes en curso, nunca después de hoy.
  const lastSelectable = todayInRange ? today : lastDay
  const dayIndex = days.indexOf(selectedDay)
  const selectDay = (day: string) => {
    haptic("light")
    setDayState({ key: periodKey, day })
  }
  const [calendarOpen, setCalendarOpen] = useState(false)
  const showToday = todayInRange && selectedDay !== today
  // Curva del mes: hasta hoy en el mes en curso, todo el período en uno pasado, nada en uno futuro.
  const chartLastIndex = todayInRange
    ? days.indexOf(today)
    : days[0] > today
      ? -1
      : days.length - 1
  const civilDate = (d: string) => fromYmd(d)!
  const markedDays = transactions.map((t) => civilDate(dateOf(t)))
  const prevDisabled = dayIndex <= 0
  const nextDisabled = dayIndex < 0 || selectedDay >= lastSelectable
  // El presupuesto de gastos usa las categorías de gasto (tope/uso). Las de ingreso se muestran
  // en su propio grupo con lo recibido en el mes (y su meta, si tienen límite).
  const expenseCategories = budget.categories.filter(
    (c) => c.type === "expense"
  )
  // En el plan: con tope, o sin tope pero con gasto en el período (tope $0: todo es exceso). Las
  // demás van aparte, en su propio grupo cerrado.
  // Las que se pasaron de su tope van primero, la más pasada arriba; después las que ya no tienen
  // margen y luego el resto, en su orden.
  const urgency = (c: CategoryDTO) =>
    c.available < 0 ? 0 : c.free <= 0 || (c.pace && c.pace.budget <= 0) ? 1 : 2
  const planCategories = expenseCategories
    .filter((c) => c.inPlan)
    .sort(
      (a, b) =>
        urgency(a) - urgency(b) ||
        Math.min(a.available, 0) - Math.min(b.available, 0)
    )
  const overCount = planCategories.filter((c) => c.available < 0).length
  // Nunca se esconde una que se pasó.
  const collapsedCategories = Math.max(VISIBLE_ROWS, overCount)
  const [allCategories, setAllCategories] = useState(false)
  // «Ver más» de los movimientos vale para el día abierto: otro día parte plegado.
  const [expandedDay, setExpandedDay] = useState<string | null>(null)
  const visibleTransactions =
    expandedDay === selectedDay
      ? dayTransactions
      : dayTransactions.slice(0, VISIBLE_ROWS)
  // Cuándo vuelve a partir el ritmo: se dice una vez, en el encabezado.
  const pace = planCategories.find((c) => c.pace)?.pace
  const paceNote =
    pace &&
    (pace.frequency === "weekly"
      ? `Se reinicia el ${resetDayFormat.format(new Date(`${pace.nextResetDate}T00:00:00Z`))}`
      : "Ritmo diario")
  const outOfPlanCategories = expenseCategories.filter((c) => !c.inPlan)
  const renderExpenseCat = (c: CategoryDTO, nested = false) => {
    // Una sin tope pero en el plan tiene tope $0: la barra se llena con lo reservado o gastado.
    const capped = c.inPlan
    // UNA cifra por fila. Pasarse del tope del mes manda sobre el ritmo; si no, lo libre del período
    // (hoy / esta semana), que el backend deja estable; sin ritmo, lo que queda del mes, ya
    // descontado lo comprometido. «X de Y» vive en el detalle que abre la fila.
    const paceLeft =
      c.pace && c.pace.budget > 0 ? c.pace.budget - c.pace.spent : null
    const over = capped && c.available < 0
    const noMargin =
      !over && capped && (c.pace ? c.pace.budget <= 0 : c.free <= 0)
    const paceOver = !over && paceLeft !== null && paceLeft < 0
    const status = !capped
      ? `${formatCLP(c.used)} gastado`
      : over
        ? `${formatCLP(-c.available)} de más`
        : noMargin
          ? "Sin margen"
          : paceLeft === null
            ? `${formatCLP(c.free)} libre del mes`
            : paceLeft < 0
              ? `${c.pace?.frequency === "weekly" ? "Semana" : "Hoy"} −${formatCLP(-paceLeft)}`
              : `${formatCLP(paceLeft)} libre`
    return (
      <button
        key={c.id}
        type="button"
        onClick={() => setDetail(c)}
        className={cn(
          "press -mx-3 flex min-h-16 w-[calc(100%+1.5rem)] items-center gap-3 rounded-lg px-3 py-2 text-left",
          nested ? "hover:bg-surface-3" : "hover:bg-secondary"
        )}
      >
        <IconTile color={c.color ?? undefined}>
          <CategoryIcon icon={c.icon} size={18} />
        </IconTile>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate font-semibold">{c.name}</span>
            <span
              className={cn(
                "shrink-0 text-callout whitespace-nowrap",
                over
                  ? "font-semibold text-destructive"
                  : paceOver
                    ? "font-semibold text-warning"
                    : "text-ink-2"
              )}
            >
              {status}
            </span>
          </span>
          {/* Gastado a la izquierda y comprometido reservado a la derecha. Va dentro del botón y la
              cifra ya está en texto. */}
          {capped && (
            <span className="mt-1.5 flex items-center gap-3">
              <ProgressBar
                spending
                value={c.used}
                committed={c.committed}
                max={c.limit}
                tone={statusTone(c.status)}
                decorative
                label={`Gastado de ${c.name}`}
                className="flex-1"
              />
              <span className="min-w-20 text-right text-caption whitespace-nowrap text-ink-3">
                de {formatCLP(c.limit)}
              </span>
            </span>
          )}
        </span>
      </button>
    )
  }
  const incomeCategories = budget.categories.filter((c) => c.type === "income")
  // Al crear/editar/eliminar un ingreso la suma puede dejar de calzar con el presupuesto global:
  // se ofrece actualizarlo (acción explícita, nunca automática — mismo criterio que antes).
  const activeIncomeTotal = budget.income

  // El servidor resuelve ambos totales con el mismo alcance que el resumen y los excedentes.
  const { spent: totalUsed, committed: totalCommitted } = budget

  const transactionEditor = (
    <TransactionModal
      tx={detailTx}
      categories={budget.categories}
      accounts={accounts}
      onOpenChange={(o) => {
        if (o) return
        setDetailTx(null)
        // Saca el `?tx=` de la barra: recargar o volver no debe reabrir el modal.
        if (openTxId)
          window.history.replaceState(null, "", window.location.pathname)
      }}
    />
  )
  const categoryEditor = (
    <CategoryModal
      key={editCat?.id ?? `new-${newCatType ?? "libre"}`}
      open={editCat !== undefined}
      onOpenChange={(o) => !o && setEditCat(undefined)}
      onDeleted={(id) => {
        if (detail?.id === id) setDetail(null)
      }}
      period={period}
      category={editCat}
      lockedType={editCat ? null : newCatType}
      remainingToAllocate={budget.remainingToAllocate}
    />
  )
  const budgetEditor = (
    <BudgetLimitModal
      key={`${period.mode}-${period.year}-${period.month}-${budget.globalLimit ?? "unset"}`}
      open={budgetLimitOpen}
      onOpenChange={setBudgetLimitOpen}
      period={period}
      current={budget.globalLimit}
      followsIncome={budget.globalLimitFollowsIncome}
      income={budget.income}
      previousMonthDebt={previousMonthDebt}
    />
  )
  const categoryDetail = (
    <CategoryDetailSheet
      // Derivada de las props frescas (no del snapshot en estado): si el modal de transacción
      // guarda encima y refresca, el usado/disponible del detalle se actualiza solo.
      category={
        detail && (budget.categories.find((c) => c.id === detail.id) ?? detail)
      }
      transactions={transactions}
      onOpenChange={(o) => !o && setDetail(null)}
      onEdit={(c) => {
        setEditCat(c)
      }}
      onOpenTx={setDetailTx}
    >
      {detail && categoryEditor}
      {detail && transactionEditor}
    </CategoryDetailSheet>
  )
  // Resumen del plan: el titular llega resuelto del servidor; la liquidez es la CLP registrada.
  const planProps = {
    income: activeIncomeTotal,
    spent: totalUsed,
    committed: totalCommitted,
    exchangeRateUnavailable: budget.exchangeRateUnavailable,
    spendable: budget.spendable,
  }

  const newExpenseCategory = () => {
    setNewCatType("expense")
    setEditCat(null)
  }

  const hasPace = budget.globalPace.budget > 0
  const dayArrow =
    "press grid size-(--ctl) shrink-0 place-items-center rounded-full text-ink-2 hover:bg-secondary hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:hover:bg-transparent"

  return (
    <AppShell
      actions={
        <MonthNav
          period={period}
          current={cycle.current}
          cycleRange={cycle.mode === "card_cycle" ? cycle.range : undefined}
          onNavigate={(y, m) => router.push(`/dashboard?year=${y}&month=${m}`)}
        />
      }
    >
      {/* Orden = urgencia de decisión: cuánto queda → qué revisar → voy bien → dónde se va → qué pasó
          → con qué cuento. Móvil: una columna en ese orden. Desde 1200 px, dos columnas (el mes a la
          izquierda; categorías y movimientos a la derecha) y las cuentas debajo a lo ancho. */}
      <div className="page-container">
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 min-[75rem]:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-6">
            {/* Estado del mes: la respuesta a "¿cuánto puedo gastar?" antes que cualquier detalle. */}
            <MonthStatus
              period={period}
              cycle={cycle}
              isCurrentMonth={isCurrentMonth}
              daysLeft={daysLeft}
              globalLimit={budget.globalLimit}
              spent={totalUsed}
              plan={planProps}
              onOpenPlan={() => setPlanOpen(true)}
            />

            <ReviewSection
              monthOverspend={budget.monthOverspend}
              capsOverspend={budget.capsOverspend}
              netPosition={summary.netPosition}
              remainingToAllocate={budget.remainingToAllocate}
              categories={budget.categories}
              onOpenPlan={() => setPlanOpen(true)}
              onOpenCategory={openCategory}
              onOpenLiquidity={() => setLiquidityOpen(true)}
            />

            {hasPace && (
              <section className="flex min-w-0 flex-col">
                <h2 className="mb-2 flex min-h-9 items-center text-title font-semibold max-md:sr-only">
                  Ritmo de gasto
                </h2>
                <div className="flex flex-col rounded-xl bg-card p-(--pad-card) text-card-foreground md:min-h-72">
                  <SpendPaceChart
                    key={periodKey}
                    collapsible
                    days={days}
                    spend={budget.globalPace.daily}
                    limit={budget.globalPace.budget}
                    income={budget.income}
                    lastIndex={chartLastIndex}
                    current={todayInRange}
                  />
                </div>
              </section>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-6">
            <SectionCard
              id="presupuestos"
              title="Categorías"
              note={paceNote}
              list={expenseCategories.length > 0}
              action={
                expenseCategories.length > 0 && (
                  <SectionAction
                    onClick={newExpenseCategory}
                    aria-label="Nueva categoría de gasto"
                  >
                    Nueva
                  </SectionAction>
                )
              }
            >
              {expenseCategories.length === 0 ? (
                // Vacío: un solo CTA (el "+ Nueva" de la cabecera se esconde mientras tanto).
                <div className="flex flex-col items-start gap-3 py-2">
                  <p className="text-callout text-ink-2">
                    Define cuánto gastar en cada categoría.
                  </p>
                  <Button variant="secondary" onClick={newExpenseCategory}>
                    <Plus aria-hidden /> Crear categoría
                  </Button>
                </div>
              ) : (
                <>
                  {planCategories.length > 0 && (
                    <div className="flex flex-col">
                      {(allCategories
                        ? planCategories
                        : planCategories.slice(0, collapsedCategories)
                      ).map((c) => renderExpenseCat(c))}
                      <MoreButton
                        hidden={planCategories.length - collapsedCategories}
                        expanded={allCategories}
                        onToggle={() => setAllCategories(!allCategories)}
                      />
                    </div>
                  )}
                  {/* Fuera del plan: consultables, cerradas al entrar o cambiar de período. */}
                  {outOfPlanCategories.length > 0 && (
                    <Collapsible
                      key={periodKey}
                      defaultOpen={false}
                      className="my-2 rounded-lg bg-secondary px-3"
                    >
                      <CollapsibleTrigger asChild>
                        <button
                          type="button"
                          className="group flex min-h-12 w-full items-center gap-2 rounded-lg text-left"
                        >
                          <span className="font-semibold">Sin tope</span>
                          <span className="text-caption text-ink-3">
                            {outOfPlanCategories.length}
                          </span>
                          <Chevron className="ml-auto" />
                        </button>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <p className="pb-1 text-caption text-ink-3">
                          Fuera del tope de gasto: no afectan lo gastado ni lo
                          disponible del plan.
                        </p>
                        <div className="flex flex-col gap-2 pb-3">
                          {outOfPlanCategories.map((c) =>
                            renderExpenseCat(c, true)
                          )}
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                </>
              )}
            </SectionCard>

            <SectionCard
              id="movimientos"
              title="Movimientos"
              list
              action={
                // El resto del período vive en Movimientos.
                <SectionAction asChild>
                  {/* Entrar: la pantalla llega desde la derecha (no como un cambio de pestaña). */}
                  <Link href="/movements" data-nav="forward">
                    Ver todos
                  </Link>
                </SectionAction>
              }
            >
              <div className="-ml-3 flex min-w-0 items-center">
                <button
                  type="button"
                  aria-label="Día anterior"
                  // aria-disabled y no disabled: al llegar al extremo el foco se queda en la flecha.
                  aria-disabled={prevDisabled || undefined}
                  onClick={() => !prevDisabled && selectDay(days[dayIndex - 1])}
                  className={dayArrow}
                >
                  <ChevronLeft className="size-5" />
                </button>
                <ResponsivePopover
                  open={calendarOpen}
                  onOpenChange={setCalendarOpen}
                  title="Elegir día"
                  className="w-auto p-3"
                  trigger={
                    <button
                      type="button"
                      aria-describedby="day-picker-hint"
                      className="press group flex min-h-(--ctl) min-w-0 items-center gap-1 rounded-md px-2 text-left font-semibold whitespace-nowrap hover:bg-secondary"
                    >
                      {/* El nombre es el texto visible. El largo («Sábado, 31 de octubre») solo
                          cabe en una columna ancha (640–1199 px); en móvil y en la columna de
                          escritorio va «Sáb 31 oct», con la fecha completa para el lector. El
                          día nuevo se anuncia al cambiarlo con las flechas. */}
                      <span aria-live="polite" className="min-w-0 truncate">
                        <span className="sm:hidden min-[75rem]:inline">
                          {formatShortDateHeader(dayIso)}
                          <span className="sr-only">
                            , {formatLongDate(dayIso)}
                          </span>
                        </span>
                        <span className="hidden sm:inline min-[75rem]:hidden">
                          {formatDateHeader(dayIso)}
                          {["Hoy", "Ayer"].includes(
                            formatDateHeader(dayIso)
                          ) && (
                            <span className="sr-only">
                              , {formatLongDate(dayIso)}
                            </span>
                          )}
                        </span>
                      </span>
                      <Chevron />
                    </button>
                  }
                >
                  <Calendar
                    mode="single"
                    locale={es}
                    required
                    selected={civilDate(selectedDay)}
                    defaultMonth={civilDate(selectedDay)}
                    startMonth={civilDate(days[0])}
                    endMonth={civilDate(lastSelectable)}
                    disabled={[
                      { before: civilDate(days[0]) },
                      { after: civilDate(lastSelectable) },
                    ]}
                    onSelect={(d) => {
                      const key = ymd(d)
                      setCalendarOpen(false)
                      if (key !== selectedDay) selectDay(key)
                    }}
                    // Un punto bajo los días con movimientos (ya están en la página).
                    modifiers={{ marked: markedDays }}
                    className="p-0"
                  />
                </ResponsivePopover>
                <span id="day-picker-hint" className="sr-only">
                  Elegir otro día
                </span>
                <button
                  type="button"
                  aria-label="Día siguiente"
                  aria-disabled={nextDisabled || undefined}
                  onClick={() => !nextDisabled && selectDay(days[dayIndex + 1])}
                  className={dayArrow}
                >
                  <ChevronRight className="size-5" />
                </button>
                {/* «Hoy», tras la flecha derecha: su columna crece de 0 y funde al aparecer. Solo en
                    el mes en curso y con otro día elegido. */}
                <div
                  inert={!showToday}
                  className={cn(
                    "grid transition-[grid-template-columns,opacity] duration-(--nav-duration) ease-(--nav-ease) motion-reduce:transition-none",
                    showToday
                      ? "grid-cols-[1fr] opacity-100"
                      : "grid-cols-[0fr] opacity-0"
                  )}
                >
                  <div className="min-w-0 overflow-hidden">
                    <Button
                      variant="outline"
                      onClick={() => selectDay(today)}
                      className="ml-1"
                    >
                      Hoy
                    </Button>
                  </div>
                </div>
              </div>
              {dayTransactions.length === 0 ? (
                <p className="py-2 text-callout text-ink-2">
                  {selectedDay === today
                    ? "Sin movimientos hoy"
                    : "Sin movimientos ese día"}
                </p>
              ) : (
                <div className="flex flex-col">
                  {visibleTransactions.map((t) => (
                    <MovementRow
                      key={t.id}
                      tx={t}
                      onOpen={setDetailTx}
                      // Tocar el cuadro del movimiento abre el detalle de SU categoría (no el movimiento).
                      onOpenCategory={openCategory}
                      className="-mx-3 w-[calc(100%+1.5rem)]"
                    />
                  ))}
                  <MoreButton
                    hidden={dayTransactions.length - VISIBLE_ROWS}
                    expanded={expandedDay === selectedDay}
                    onToggle={() =>
                      setExpandedDay(
                        expandedDay === selectedDay ? null : selectedDay
                      )
                    }
                  />
                </div>
              )}
            </SectionCard>
          </div>

          {/* Cuentas: consulta, no decisión diaria. Arriba, lo disponible en total (en negativo ya lo
              dice «Por revisar»). */}
          <SectionCard
            title="Cuentas"
            list={accounts.length > 0}
            className="min-[75rem]:col-span-2"
            action={
              accounts.length > 0 && (
                <SyncBancoChileButton
                  variant="row"
                  outlookResult={onboarding ? null : outlookResult}
                  outlookReason={outlookReason}
                />
              )
            }
          >
            {accounts.length === 0 ? (
              <SyncBancoChileButton
                outlookResult={onboarding ? null : outlookResult}
                outlookReason={outlookReason}
              />
            ) : (
              <>
                {/* Caja menos sobregiro usado (no solo la caja); abre el detalle de liquidez. */}
                {summary.netPosition >= 0 && (
                  <ListRow
                    onClick={() => setLiquidityOpen(true)}
                    icon={
                      <IconTile>
                        <Wallet />
                      </IconTile>
                    }
                    title="Disponible en cuentas"
                    value={formatCLP(summary.netPosition)}
                  />
                )}
                {accounts.map((a) => (
                  <AccountRow
                    key={a.id}
                    account={a}
                    onClick={() => setInfoAccountId(a.id)}
                  />
                ))}
              </>
            )}
          </SectionCard>
        </div>
      </div>

      {/* Superficies (adaptativas: dialog en escritorio, sheet en móvil).
          La búsqueda vive en el marco (AppFrame): es la misma
          en toda la app. */}
      <LiquidityDetailModal
        open={liquidityOpen}
        onOpenChange={setLiquidityOpen}
        accounts={accounts}
        cash={summary.activeCash}
        overdraftDebt={summary.overdraftDebt}
      />
      <AccountInfoModal
        account={infoAccount}
        onOpenChange={(o) => !o && setInfoAccountId(null)}
      />
      {!planOpen && categoryDetail}
      {!planOpen && !detail && categoryEditor}
      {!planOpen && budgetEditor}
      <PlanSheet
        open={planOpen}
        onOpenChange={setPlanOpen}
        period={period}
        cycleRange={cycle.mode === "card_cycle" ? cycle.range : undefined}
        mode={cycle.mode}
        closing={cycle.closing}
        globalLimit={budget.globalLimit}
        globalLimitFollowsIncome={budget.globalLimitFollowsIncome}
        allocated={budget.allocated}
        expenseCategories={budget.categories.filter(
          (c) => c.type === "expense"
        )}
        incomeCategories={incomeCategories}
        activeIncomeTotal={activeIncomeTotal}
        transactions={transactions}
        previousMonthDebt={previousMonthDebt}
        onEditBudget={() => {
          setBudgetLimitOpen(true)
        }}
        onOpenIncomeCategory={(cat) => {
          setDetail(cat)
        }}
        onNewIncomeCategory={() => {
          setNewCatType("income")
          setEditCat(null)
        }}
      >
        {budgetEditor}
        {categoryDetail}
        {!detail && categoryEditor}
      </PlanSheet>
      {!detail && transactionEditor}

      {onboarding && (
        <OnboardingFlow
          status={onboardingStatus}
          globalLimit={budget.globalLimit}
          totalSpent={totalUsed}
          transactions={transactions}
          outlookResult={outlookResult}
          outlookReason={outlookReason}
          onFinish={() => {
            setOnboarding(false)
            router.replace("/dashboard", { scroll: false })
          }}
        />
      )}
    </AppShell>
  )
}

// Pliega una lista larga: «Ver 5 más» / «Ver menos». Sin filas escondidas no se dibuja.
function MoreButton({
  hidden,
  expanded,
  onToggle,
}: {
  hidden: number
  expanded: boolean
  onToggle: () => void
}) {
  if (hidden <= 0) return null
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      className="press group -mx-3 flex min-h-11 w-[calc(100%+1.5rem)] items-center justify-center gap-2 rounded-lg px-3 text-callout font-semibold text-ink-2 hover:bg-secondary"
    >
      {expanded ? "Ver menos" : `Ver ${hidden} más`}
      <Chevron />
    </button>
  )
}
