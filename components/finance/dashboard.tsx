"use client"

import { type ReactNode, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowUpRight, ChevronLeft, ChevronRight, Plus } from "lucide-react"
import { es } from "date-fns/locale"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { ResponsivePopover } from "@/components/ui/responsive-modal"
import { haptic } from "@/lib/haptics"
import { AppShell } from "./app-shell"
import { MonthNav } from "./month-nav"
import { MonthHero } from "./month-hero"
import { PeriodSummary } from "./month-status"
import { ReviewSection } from "./review-section"
import { PlanSheet } from "./plan-sheet"
import { AccountWallet } from "./account-wallet"
import { BalanceViewSwitch, type BalanceView } from "./account-card"
import { MovementLookupProvider } from "./movement-icon"
import { MovementRow } from "./movement-row"
import { CategoryIcon } from "./category-icons"
import { Chevron, IconTile, ProgressBar } from "./blocks"
import { CategoryModal } from "./category-modal"
import { BudgetLimitModal } from "./budget-limit-modal"
import { CategoryDetailSheet } from "./category-detail-sheet"
import { AccountInfoModal } from "./account-info-modal"
import { LiquidityDetailModal, NetBalanceButton } from "./liquidity-detail-modal"
import { ThirdPartyButton, ThirdPartyModal } from "./third-party/third-party-modal"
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
  monthName,
  ymd,
  todayKey,
} from "@/lib/finance-format"
import { dateOf, daysLeftIn } from "@/lib/day-spend"
import { periodStatus } from "@/lib/period-status"
import { categoryAmounts } from "@/lib/plan-bars"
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
import type { ThirdPartyOverviewDTO } from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"

const resetDayFormat = new Intl.DateTimeFormat("es-CL", {
  weekday: "long",
  timeZone: "UTC",
})

export type CycleProps = {
  mode: PeriodMode
  range: PeriodRange
  closing: { date: string; estimated: boolean; estimate?: string }
  current: { year: number; month: number }
}

type Props = {
  period: { year: number; month: number; mode: "calendar" | "card_cycle" }
  cycle: CycleProps
  summary: LiquidityDTO
  accounts: AccountDTO[]
  thirdParty: ThirdPartyOverviewDTO
  budget: BudgetViewDTO
  transactions: TransactionDTO[]
  previousMonthDebt: number
  outlookResult: string | null
  outlookReason: string | null
  pendingTransfers: number
  onboardingStatus: OnboardingStatus
  openTx: TransactionDTO | null
}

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
  id, title, action, children, className,
}: {
  id: string
  title: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      id={id}
      aria-labelledby={id + "-title"}
      tabIndex={-1}
      className={cn("min-w-0 scroll-mt-[calc(var(--top-bar-h)+1rem)]", className)}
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
  thirdParty,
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
  const [onboarding, setOnboarding] = useState(!onboardingStatus.completed)
  const [liquidityOpen, setLiquidityOpen] = useState(false)
  const [balanceView, setBalanceView] = useState<BalanceView>("bank")
  const [thirdPartyOpen, setThirdPartyOpen] = useState(false)
  const [detail, setDetail] = useState<CategoryDTO | null>(null)
  const [detailTx, setDetailTx] = useState<TransactionDTO | null>(openTx)
  const openTxId = openTx?.id ?? null
  const [linkedTxId, setLinkedTxId] = useState(openTxId)
  if (openTxId !== linkedTxId) {
    setLinkedTxId(openTxId)
    setDetailTx(openTx)
  }
  const [editCat, setEditCat] = useState<CategoryDTO | null | undefined>(
    undefined
  )
  const [newCatType, setNewCatType] = useState<"income" | "expense" | null>(
    null
  )
  const [infoAccountId, setInfoAccountId] = useState<string | null>(null)
  const infoAccount = accounts.find((a) => a.id === infoAccountId) ?? null
  const [budgetLimitOpen, setBudgetLimitOpen] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [planIncome, setPlanIncome] = useState(false)
  const openPlan = (income: boolean) => {
    setPlanIncome(income)
    setPlanOpen(true)
  }

  const today = todayKey()
  const status = periodStatus(period, cycle.current)
  const isCurrentMonth = status === "current"
  const closed = status === "closed"
  const daysLeft = isCurrentMonth ? daysLeftIn(cycle.range, today) : 0
  const days = daysOf(cycle.range)
  const lastDay = days[days.length - 1]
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
  const openCategory = (id: string) => {
    const cat = budget.categories.find((c) => c.id === id)
    if (cat) setDetail(cat)
  }
  const dayIso = `${selectedDay}T00:00:00.000Z`
  const lastSelectable = todayInRange ? today : lastDay
  const dayIndex = days.indexOf(selectedDay)
  const selectDay = (day: string) => {
    haptic("light")
    setDayState({ key: periodKey, day })
  }
  const [calendarOpen, setCalendarOpen] = useState(false)
  const showToday = todayInRange && selectedDay !== today
  const chartLastIndex = todayInRange
    ? days.indexOf(today)
    : days[0] > today
      ? -1
      : days.length - 1
  const civilDate = (d: string) => fromYmd(d)!
  const markedDays = transactions.map((t) => civilDate(dateOf(t)))
  const prevDisabled = dayIndex <= 0
  const nextDisabled = dayIndex < 0 || selectedDay >= lastSelectable
  const expenseCategories = budget.categories.filter(
    (c) => c.type === "expense"
  )
  const planCategories = overLimitFirst(
    expenseCategories.filter((c) => c.inPlan)
  )
  const [expandedDay, setExpandedDay] = useState<string | null>(null)
  const allMovements = expandedDay === selectedDay
  const outOfPlanCategories = expenseCategories.filter((c) => !c.inPlan)
  const renderExpenseCat = (c: CategoryDTO) => {
    const capped = c.inPlan
    const over = capped && c.available < 0
    const paceLeft = !over && c.pace && c.pace.budget > 0 ? c.pace.budget - c.pace.spent : null
    const noMargin = !over && !!c.pace && c.pace.budget <= 0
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
            : amounts.free < 0
              ? [formatCLP(-amounts.free), "Te faltarían"]
            : [<>quedan <span className="tabular">{formatCLP(free)}</span></>, ""]
    const tone: "alert" | "warn" | "default" =
      noMargin ||
      (paceLeft !== null && c.pace?.status === "excedido") ||
      over
        ? "alert"
        : (paceLeft !== null && c.pace?.status === "alerta") ||
            (!closed && paceLeft === null && capped && c.free < 0)
          ? "warn"
          : "default"
    const meta = !capped
      ? "Sin tope"
      : over
        ? `${formatCLP(c.used)} de ${formatCLP(c.limit)}`
        : `Tope ${formatCLP(c.limit)}`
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
        {capped && (
          <ProgressBar
            spending
            value={c.used}
            committed={amounts.reserved}
            max={c.limit}
            decorative
            label={`Gastado de ${c.name}`}
            className="col-span-2 col-start-2 mt-1"
          />
        )}
      </button>
    )
  }
  const incomeCategories = budget.categories.filter((c) => c.type === "income")
  const activeIncomeTotal = budget.income

  const transactionEditor = (
    <TransactionModal
      tx={detailTx}
      categories={budget.categories}
      accounts={accounts}
      onOpenChange={(o) => {
        if (o) return
        setDetailTx(null)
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
    <MovementLookupProvider accounts={accounts} categories={budget.categories} closed={closed}>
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
      <MonthHero
        key={periodKey}
        period={period}
        current={cycle.current}
        status={status}
        budget={budget}
        days={days}
        lastIndex={chartLastIndex}
        daysLeft={daysLeft}
        selectedDay={selectedDay}
        onSelectDay={(day) => day !== selectedDay && selectDay(day)}
        onOpenPlan={() => openPlan(false)}
      />
      <div className="page-container @container/home">
        <ReviewSection
          monthOverspend={budget.monthOverspend}
          capsOverspend={budget.capsOverspend}
          categories={budget.categories}
          onOpenPlan={() => openPlan(false)}
          onOpenCategory={openCategory}
        />
        <div className="grid grid-cols-1 gap-x-[5%] gap-y-8 pt-5 @min-[50rem]/home:grid-cols-[minmax(0,1fr)_20rem] @min-[72rem]/home:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_21rem] @min-[72rem]/home:gap-x-12">
            <DashboardSection
              id="presupuestos"
              title="Categorías"
              className="@min-[50rem]/home:col-start-1 @min-[72rem]/home:col-start-2 @min-[72rem]/home:row-start-1"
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
                    <div className="grid grid-cols-1 gap-x-8 gap-y-1">
                      {planCategories.map(renderExpenseCat)}
                    </div>
                  )}
                  {outOfPlanCategories.length > 0 && (
                    <details className={cn("group", planCategories.length > 0 && "mt-3")}>
                      <summary className="press -mx-3 flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 hover:bg-secondary [&::-webkit-details-marker]:hidden">
                        <h3 className="flex flex-1 items-center gap-2 font-semibold">
                          Sin tope
                          <span className="text-caption text-ink-3">{outOfPlanCategories.length}</span>
                        </h3>
                        <Chevron className="group-open:rotate-180" />
                      </summary>
                      <p className="pb-1 text-caption text-ink-3">
                        Estas categorías no tienen un tope propio. Sus gastos también cuentan en el plan.
                      </p>
                      <div className="grid grid-cols-1 gap-x-8 gap-y-1">
                        {outOfPlanCategories.map(renderExpenseCat)}
                      </div>
                    </details>
                  )}
                </>
              )}
            </DashboardSection>

            <DashboardSection
              id="movimientos"
              title="Movimientos"
              className="@min-[50rem]/home:col-start-1 @min-[72rem]/home:row-start-1"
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

          <div className="min-w-0 @min-[50rem]/home:col-start-2 @min-[50rem]/home:row-span-2 @min-[50rem]/home:row-start-1 @min-[72rem]/home:col-start-3 @min-[72rem]/home:row-span-1">
            <DashboardSection
              id="cuentas"
              title="Cuentas"
              action={
                <SyncBancoChileButton
                  outlookResult={onboarding ? null : outlookResult}
                  outlookReason={outlookReason}
                  pendingTransfers={pendingTransfers}
                />
              }
            >
              <div className="mx-auto mb-2 w-full max-w-md">
                <IncomeRow
                  income={budget.income}
                  progress={budget.incomeProgress}
                  periodName={monthName(period.month).toLowerCase()}
                  onClick={() => openPlan(true)}
                />
              </div>
              {accounts.length > 0 ? (
                <div className="mx-auto w-full max-w-md">
                  <NetBalanceButton
                    summary={summary}
                    onClick={() => setLiquidityOpen(true)}
                  />
                  <ThirdPartyButton overview={thirdParty} onClick={() => setThirdPartyOpen(true)} />
                  {accounts.some((a) => a.thirdParty?.reserved) && (
                    <div className="mb-4">
                      <BalanceViewSwitch value={balanceView} onChange={setBalanceView} />
                    </div>
                  )}
                  <AccountWallet accounts={accounts} view={balanceView} onOpen={setInfoAccountId} />
                </div>
              ) : (
                <p className="max-w-sm text-callout text-ink-2">
                  Conecta el correo de tu banco para ver aquí tus cuentas y movimientos.
                </p>
              )}
            </DashboardSection>
          </div>
        </div>
      </div>

      <LiquidityDetailModal
        open={liquidityOpen}
        onOpenChange={setLiquidityOpen}
        summary={summary}
      />
      <ThirdPartyModal open={thirdPartyOpen} onOpenChange={setThirdPartyOpen} overview={thirdParty} />
      <AccountInfoModal
        account={infoAccount}
        transactions={transactions}
        periodName={monthName(period.month).toLowerCase()}
        view={balanceView}
        onViewChange={setBalanceView}
        onOpenTx={setDetailTx}
        onOpenChange={(o) => !o && setInfoAccountId(null)}
      >
        {infoAccount && transactionEditor}
      </AccountInfoModal>
      {!planOpen && categoryDetail}
      {!planOpen && !detail && categoryEditor}
      {!planOpen && budgetEditor}
      <PlanSheet
        open={planOpen}
        showIncome={planIncome}
        closed={closed}
        planSummary={planSummary}
        onOpenChange={setPlanOpen}
        period={period}
        cycleRange={cycle.mode === "card_cycle" ? cycle.range : undefined}
        mode={cycle.mode}
        closing={cycle.closing}
        globalLimit={budget.globalLimit}
        globalLimitFollowsIncome={budget.globalLimitFollowsIncome}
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
      {!detail && !infoAccount && transactionEditor}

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
    </MovementLookupProvider>
  )
}

function IncomeRow({
  income,
  progress,
  periodName,
  onClick,
}: {
  income: number
  progress: BudgetViewDTO["incomeProgress"]
  periodName: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className="press -mx-3 flex min-h-11 w-[calc(100%+1.5rem)] items-center justify-between gap-3 px-3 py-1.5 text-left text-callout hover:bg-secondary"
    >
      <span className="text-ink-2">
        Ingresos de {periodName}
        {progress && progress.pending > 0 && (
          <span className="block text-caption text-ink-3">Faltan {formatCLP(progress.pending)} por recibir</span>
        )}
      </span>
      <span className="font-semibold whitespace-nowrap">{formatCLP(income)}</span>
    </button>
  )
}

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
