"use client"

import { type ReactNode, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowUpRight, ChevronLeft, ChevronRight, Plus } from "lucide-react"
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
import { MonthStatus, PeriodSummary } from "./month-status"
import { ReviewSection } from "./review-section"
import { PlanSheet } from "./plan-sheet"
import { OwnTransfersEntry } from "./own-transfers/own-transfers-entry"
import { AccountWallet } from "./account-wallet"
import { MovementRow } from "./movement-row"
import { SpendPaceChart } from "./spend-pace-chart"
import { CategoryIcon } from "./category-icons"
import { Chevron, IconTile, ProgressBar, statusTone } from "./blocks"
import { CategoryModal } from "./category-modal"
import { BudgetLimitModal } from "./budget-limit-modal"
import { CategoryDetailSheet, categoryAmounts } from "./category-detail-sheet"
import { AccountInfoModal } from "./account-info-modal"
import { LiquidityDetailModal, NetBalanceButton } from "./liquidity-detail-modal"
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
import { periodStatus } from "@/lib/period-status"
import { VISIBLE_ROWS, overLimitFirst } from "@/lib/finance-lists"
import {
  daysOf,
  type PeriodMode,
  type PeriodRange,
} from "@/arch/shared/billing-cycle"
import type {
  AccountDTO,
  BudgetViewDTO,
  CategoryDTO,
  LiquidityDTO,
  TransactionDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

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
  summary: LiquidityDTO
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
  pendingTransfers: number
  onboardingStatus: OnboardingStatus
  // `?tx=<id>` de la notificación de movimiento, ya resuelto en el servidor (aunque sea de otro
  // período): abre ese modal al entrar.
  openTx: TransactionDTO | null
}

// Solo acompaña los títulos que aparecen al bajar. Cifras y controles quedan quietos.
function enterSection(heading: HTMLHeadingElement | null) {
  if (!heading || !window.IntersectionObserver || !heading.animate) return
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)")
  if (reduced.matches || heading.getBoundingClientRect().top < window.innerHeight) return
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return
    observer.disconnect()
    if (!reduced.matches) {
      heading.animate([{ transform: "translateY(6px)" }, { transform: "translateY(0)" }], {
        duration: 200,
        easing: getComputedStyle(heading).getPropertyValue("--ease-out").trim(),
      })
    }
  })
  observer.observe(heading)
  return () => observer.disconnect()
}

function DashboardSection({
  id, title, action, children,
}: {
  id: string
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section
      id={id}
      aria-labelledby={id + "-title"}
      tabIndex={-1}
      className="min-w-0 scroll-mt-[calc(var(--top-bar-h)+1rem)]"
    >
      <div className="mb-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <h2 ref={enterSection} id={id + "-title"} className="text-screen-title font-semibold tracking-tight">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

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
  pendingTransfers,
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
  const status = periodStatus(period, cycle.current)
  const isCurrentMonth = status === "current"
  const closed = status === "closed"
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
  const { sorted: planCategories, visible: collapsedCategories } = overLimitFirst(
    expenseCategories.filter((c) => c.inPlan)
  )
  // «Ver más» vale para el período o el día abierto: al cambiarlo, la lista parte plegada.
  const [expandedPeriod, setExpandedPeriod] = useState<string | null>(null)
  const allCategories = expandedPeriod === periodKey
  const [expandedDay, setExpandedDay] = useState<string | null>(null)
  const allMovements = expandedDay === selectedDay
  const outOfPlanCategories = expenseCategories.filter((c) => !c.inPlan)
  const renderExpenseCat = (c: CategoryDTO) => {
    // Una sin tope pero en el plan tiene tope $0: la barra se llena con lo reservado o gastado.
    const capped = c.inPlan
    // UNA cifra por fila. Pasarse del tope del mes manda sobre el ritmo. Con ritmo (mes en curso y con tope), lo libre del período (hoy / esta
    // semana), que el backend deja estable; sin ritmo, lo que queda del mes. «X de Y» vive en el
    // detalle que abre la fila. La cifra va en su columna y lo que significa, debajo a la derecha.
    const over = capped && c.available < 0
    const paceLeft = !over && c.pace && c.pace.budget > 0 ? c.pace.budget - c.pace.spent : null
    // Con ritmo pero sin presupuesto del período, ya no queda nada que repartir.
    const noMargin = !over && !!c.pace && c.pace.budget <= 0
    // La reserva de pagos pendientes solo afecta la proyección.
    const amounts = categoryAmounts(c, closed)
    const free = Math.max(0, amounts.free)
    const weekly = c.pace?.frequency === "weekly"
    const [figure, figureLabel] = noMargin
      ? ["Sin margen", ""]
      : paceLeft !== null
        ? [formatCLP(Math.abs(paceLeft)), paceLeft < 0
            ? weekly ? "Exceso semanal" : "Exceso de hoy"
            : weekly ? "Libre esta semana" : "Libre hoy"]
        : !capped
          ? [formatCLP(c.used), "Gastado"]
          : over
            ? [formatCLP(-c.available), "Sobre el tope"]
            : [<>quedan <span className="tabular">{formatCLP(free)}</span></>, ""]
    const tone: "alert" | "warn" | "default" =
      noMargin ||
      (paceLeft !== null && c.pace?.status === "excedido") ||
      over
        ? "alert"
        : (paceLeft !== null && c.pace?.status === "alerta") ||
            // Sin pasarse del tope, pero lo comprometido ya se come lo que queda: «quedan $0».
            (!closed && paceLeft === null && capped && c.free < 0)
          ? "warn"
          : "default"
    const meta = capped ? `Tope ${formatCLP(c.limit)}` : "Sin tope"
    return (
      <button
        key={c.id}
        type="button"
        onClick={() => setDetail(c)}
        className="press -mx-3 grid min-h-16 w-[calc(100%+1.5rem)] grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 p-3 text-left hover:bg-secondary"
      >
        <IconTile
          color={c.color ?? undefined}
          className={capped ? "row-span-3" : "row-span-2"}
        >
          <CategoryIcon icon={c.icon} size={18} />
        </IconTile>
        <span className="min-w-0 truncate text-body font-semibold">{c.name}</span>
        <span
          className={cn(
            "text-right font-semibold whitespace-nowrap",
            tone === "alert" && "text-destructive",
            tone === "warn" && "text-warning"
          )}
        >
          {figure}
        </span>
        <span className="col-span-2 col-start-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-caption">
          <span className="flex flex-wrap gap-x-3 text-ink-2">
            <span className="whitespace-nowrap">{meta}</span>
            {weekly && c.pace && !over && (
              <span className="whitespace-nowrap text-ink-3">
                Reinicia el {resetDayFormat.format(new Date(`${c.pace.nextResetDate}T00:00:00Z`))}
              </span>
            )}
          </span>
          {figureLabel && (
            <span className="ml-auto text-right whitespace-nowrap text-ink-3">{figureLabel}</span>
          )}
        </span>
        {/* Gastado a la izquierda y comprometido reservado a la derecha; se tiñe con el estado del
            servidor, como antes del rediseño. Va dentro del botón y la cifra ya está en texto. */}
        {capped && (
          <ProgressBar
            spending
            value={c.used}
            committed={amounts.reserved}
            max={c.limit}
            tone={statusTone(c.status)}
            decorative
            label={`Gastado de ${c.name}`}
            className="col-span-2 col-start-2 mt-1 h-1 rounded-none [&>i]:rounded-none [&>i]:transition-none"
          />
        )}
      </button>
    )
  }
  const incomeCategories = budget.categories.filter((c) => c.type === "income")
  // Al crear/editar/eliminar un ingreso la suma puede dejar de calzar con el presupuesto global:
  // se ofrece actualizarlo (acción explícita, nunca automática — mismo criterio que antes).
  const activeIncomeTotal = budget.income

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
      incomeProgress={budget.incomeProgress}
      closed={closed}
      previousMonthDebt={previousMonthDebt}
    />
  )
  const categoryDetail = (
    <CategoryDetailSheet
      closed={closed}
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
  const planSummary = (
    <PeriodSummary
      period={period}
      current={cycle.current}
      status={status}
      daysLeft={daysLeft}
      globalLimit={budget.globalLimit}
      plan={budget}
    />
  )

  const newExpenseCategory = () => {
    setNewCatType("expense")
    setEditCat(null)
  }

  const dayArrow =
    "press grid size-(--ctl) shrink-0 place-items-center rounded-md text-ink-2 hover:bg-secondary hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:hover:bg-transparent"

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
      <div className="page-container @container/home">
        <div className="grid grid-cols-1 gap-y-7 pt-3 md:pt-5 @min-[50rem]/home:grid-cols-[minmax(0,1fr)_clamp(20rem,42%,28rem)] @min-[50rem]/home:gap-x-[5%] @min-[50rem]/home:gap-y-10">
          <div className="min-w-0">
            <MonthStatus
              period={period}
              globalLimit={budget.globalLimit}
              onOpenPlan={() => setPlanOpen(true)}
            >
              {planSummary}
            </MonthStatus>
            <ReviewSection
              monthOverspend={budget.monthOverspend}
              capsOverspend={budget.capsOverspend}
              netPosition={isCurrentMonth ? summary.netPosition : null}
              categories={budget.categories}
              onOpenPlan={() => setPlanOpen(true)}
              onOpenCategory={openCategory}
              onOpenLiquidity={() => setLiquidityOpen(true)}
            />
          </div>

          <div className="flex min-w-0 flex-col">
            <SpendPaceChart
              key={periodKey}
              planTotals={{ spent: budget.spent, limit: budget.globalLimit }}
              days={days}
              spend={budget.globalPace.daily}
              limit={budget.globalPace.budget}
              lastIndex={chartLastIndex}
              current={todayInRange}
            />
            {budget.globalPace.budget <= 0 && (
              <Button variant="link" onClick={() => setPlanOpen(true)} className="mt-1 self-start px-0 text-callout">
                Ajustar plan <ArrowUpRight aria-hidden />
              </Button>
            )}
          </div>

          <div className="min-w-0 @min-[50rem]/home:col-start-2 @min-[50rem]/home:row-start-2">
            <DashboardSection
              id="cuentas"
              title="Cuentas"
              action={
                <SyncBancoChileButton
                  outlookResult={onboarding ? null : outlookResult}
                  outlookReason={outlookReason}
                />
              }
            >
              {accounts.length > 0 ? (
                <div className="mx-auto w-full max-w-md">
                  <NetBalanceButton
                    summary={summary}
                    onClick={() => setLiquidityOpen(true)}
                  />
                  <AccountWallet accounts={accounts} onOpen={setInfoAccountId} />
                </div>
              ) : (
                <p className="max-w-sm text-callout text-ink-2">
                  Conecta el correo de tu banco para ver aquí tus cuentas y movimientos.
                </p>
              )}
              <OwnTransfersEntry pending={pendingTransfers} />
            </DashboardSection>
          </div>

          <div className="@container/activity flex min-w-0 flex-col gap-7 @min-[50rem]/home:gap-8">
            <DashboardSection
              id="movimientos"
              title="Movimientos"
              action={
                <Link
                  href="/movements"
                  data-nav="forward"
                  className="inline-flex min-h-(--ctl) items-center gap-1 text-callout font-semibold text-primary hover:underline"
                >
                  Ver todos
                  <ArrowUpRight aria-hidden className="size-4" />
                </Link>
              }
            >
              <div className="@container/day -ml-3 mb-2 flex min-w-0 items-center gap-1">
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
                      {/* Fecha corta en columnas angostas y completa para el lector de pantalla. */}
                      <span aria-live="polite" className="min-w-0 truncate">
                        <span className="@min-[30rem]/day:hidden">
                          {formatShortDateHeader(dayIso)}
                          <span className="sr-only">, {formatLongDate(dayIso)}</span>
                        </span>
                        <span className="hidden @min-[30rem]/day:inline">
                          {formatDateHeader(dayIso)}
                          {["Hoy", "Ayer"].includes(formatDateHeader(dayIso)) && (
                            <span className="sr-only">, {formatLongDate(dayIso)}</span>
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
                {showToday && (
                  <Button variant="link" onClick={() => selectDay(today)} className="ml-1 px-2 text-callout">
                    Hoy
                  </Button>
                )}
              </div>
              {dayTransactions.length === 0 ? (
                <p className="py-2 text-callout text-ink-2">
                  {selectedDay === today
                    ? "Sin movimientos hoy"
                    : "Sin movimientos ese día"}
                </p>
              ) : (
                <div className="flex flex-col gap-1">
                  {(allMovements ? dayTransactions : dayTransactions.slice(0, VISIBLE_ROWS)).map((t) => (
                    <MovementRow
                      key={t.id}
                      tx={t}
                      onOpen={setDetailTx}
                      // Tocar el cuadro del movimiento abre el detalle de SU categoría (no el movimiento).
                      onOpenCategory={openCategory}
                      className="-mx-3 w-[calc(100%+1.5rem)] rounded-none py-1"
                    />
                  ))}
                  <MoreButton
                    hidden={dayTransactions.length - VISIBLE_ROWS}
                    expanded={allMovements}
                    onToggle={() => setExpandedDay(allMovements ? null : selectedDay)}
                  />
                </div>
              )}
            </DashboardSection>

            <DashboardSection
              id="presupuestos"
              title="Categorías"
              action={
                expenseCategories.length > 0 && (
                  <Button
                    variant="link"
                    onClick={newExpenseCategory}
                    aria-label="Nueva categoría de gasto"
                    className="gap-1 px-0 text-callout hover:bg-transparent hover:underline"
                  >
                    <Plus aria-hidden /> Nueva
                  </Button>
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
                    <>
                      <div className="grid grid-cols-1 gap-x-8 gap-y-1 @min-[41rem]/activity:grid-cols-2">
                        {(allCategories
                          ? planCategories
                          : planCategories.slice(0, collapsedCategories)
                        ).map(renderExpenseCat)}
                      </div>
                      <MoreButton
                        hidden={planCategories.length - collapsedCategories}
                        expanded={allCategories}
                        onToggle={() => setExpandedPeriod(allCategories ? null : periodKey)}
                      />
                    </>
                  )}
                  {/* Fuera del plan: consultables, cerradas al entrar o cambiar de período. */}
                  {outOfPlanCategories.length > 0 && (
                    <Collapsible
                      key={periodKey}
                      defaultOpen={false}
                      className={planCategories.length > 0 ? "mt-3" : undefined}
                    >
                      <CollapsibleTrigger asChild>
                        <button
                          type="button"
                          className="group flex min-h-12 w-full items-center gap-2 rounded-lg text-left"
                        >
                          <span className="font-semibold">Sin tope</span>
                          <span className="text-caption text-ink-3">{outOfPlanCategories.length}</span>
                          <Chevron className="ml-auto" />
                        </button>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <p className="pb-1 text-caption text-ink-3">
                          Estas categorías no tienen un tope propio. Sus gastos también cuentan en el plan.
                        </p>
                        <div className="grid grid-cols-1 gap-x-8 gap-y-1 pb-3 @min-[41rem]/activity:grid-cols-2">
                          {outOfPlanCategories.map(renderExpenseCat)}
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                </>
              )}
            </DashboardSection>
          </div>
        </div>
      </div>

      {/* Superficies (adaptativas: dialog en escritorio, sheet en móvil).
          La búsqueda vive en el marco (AppFrame): es la misma
          en toda la app. */}
      <LiquidityDetailModal
        open={liquidityOpen}
        onOpenChange={setLiquidityOpen}
        summary={summary}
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
        closed={closed}
        planSummary={planSummary}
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
        incomeProgress={budget.incomeProgress}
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
          totalSpent={budget.spent}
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
    <Button
      variant="link"
      aria-expanded={expanded}
      onClick={onToggle}
      className="group min-h-11 gap-1 self-start px-0 text-callout hover:bg-transparent hover:underline"
    >
      {expanded ? "Ver menos" : `Ver ${hidden} más`}
      <Chevron className="text-current" />
    </Button>
  )
}
