"use client"

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { SlidersHorizontal } from "lucide-react"

import { formatCLP, formatDateHeader, fromYmd, monthName } from "@/lib/finance-format"
import { netTotal } from "@/lib/finance-lists"
import { periodStatus } from "@/lib/period-status"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { AppShell } from "./app-shell"
import { MonthNav } from "./month-nav"
import { Segmented } from "./segmented"
import { MovementLookupProvider } from "./movement-icon"
import { MovementRow } from "./movement-row"
import { TransactionModal } from "./transaction-modal"
import {
  FilterControls,
  SEARCH_INPUT_ID,
  SearchField,
  DIRS,
  activeFilterCount,
  filtersToParams,
  type Dir,
  type FilterValues,
} from "./transaction-filters"
import type {
  AccountDTO,
  AmountBoundsDTO,
  CategoryDTO,
  TransactionDTO,
  TransactionPage,
} from "@/arch/v1/application/finance-use-cases/finance-read"

const NO_USAGE: CategoryDTO[] = []

export function MovementsView({
  period,
  current,
  cycleRange,
  result,
  pending,
  spent,
  received,
  accounts,
  categories,
  amountBounds,
  filters,
  allMonths = false,
}: {
  allMonths?: boolean
  period: { year: number; month: number }
  current: { year: number; month: number }
  cycleRange?: { start: string; end: string }
  result: TransactionPage
  pending: TransactionDTO[]
  spent: number
  received: number
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  amountBounds: AmountBoundsDTO
  filters: {
    q: string
    direction: Dir
    categoryId: string
    bank: string
    from?: string
    to?: string
    amountMin?: number
    amountMax?: number
  }
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [detailTx, setDetailTx] = useState<TransactionDTO | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [loading, startLoading] = useTransition()

  const [values, setValues] = useState<FilterValues>(() => {
    const from = fromYmd(filters.from)
    return {
      q: filters.q,
      direction: filters.direction,
      categoryId: filters.categoryId,
      bank: filters.bank,
      range: from ? { from, to: fromYmd(filters.to) } : undefined,
      amount: [
        filters.amountMin ?? amountBounds.min,
        filters.amountMax ?? amountBounds.max,
      ],
    }
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  function changeFilters(next: FilterValues) {
    const typing =
      next.q !== values.q ||
      next.amount[0] !== values.amount[0] ||
      next.amount[1] !== values.amount[1]
    setValues(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(
      () => {
        const params = filtersToParams(next, amountBounds)
        const currentParams = new URLSearchParams(window.location.search)
        for (const key of ["year", "month", "buscar"]) {
          const kept = currentParams.get(key)
          if (kept) params.set(key, kept)
        }
        startLoading(() =>
          router.replace(`/movements?${params.toString()}`, { scroll: false })
        )
      },
      typing ? 300 : 0
    )
  }

  function goPeriod(year: number, month: number) {
    const params = new URLSearchParams(searchParams.toString())
    params.set("year", String(year))
    params.set("month", String(month))
    for (const k of ["page", "from", "to", "buscar"]) params.delete(k)
    setValues((v) => ({ ...v, range: undefined }))
    startLoading(() => router.push(`/movements?${params.toString()}`))
  }
  function pageHref(page: number) {
    const params = new URLSearchParams(searchParams.toString())
    if (page > 1) params.set("page", String(page))
    else params.delete("page")
    return `/movements?${params.toString()}`
  }

  const filterCount = activeFilterCount(values, amountBounds)
  const filterProps = {
    value: values,
    onChange: changeFilters,
    categories,
    accounts,
    amountBounds,
  }

  const groups: { key: string; header: string; txs: TransactionDTO[] }[] = []
  for (const tx of result.items) {
    const key = tx.date.slice(0, 10)
    if (groups.at(-1)?.key !== key)
      groups.push({ key, header: formatDateHeader(tx.date), txs: [] })
    groups[groups.length - 1].txs.push(tx)
  }

  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize))
  const first = (result.page - 1) * result.pageSize + 1
  const last = first + result.items.length - 1
  const hasFilters = [...searchParams.keys()].some((k) => !["year", "month", "page", "buscar"].includes(k))
  const searching = searchParams.has("buscar")

  const dayTotal = (index: number) => {
    const cutBefore = index === 0 && result.page > 1
    const cutAfter = index === groups.length - 1 && result.page < totalPages
    return hasFilters || cutBefore || cutAfter
      ? null
      : netTotal(groups[index].txs.filter((t) => t.status === "confirmed"))
  }

  const mes = monthName(period.month).toLowerCase()
  const totalLabel = result.total.toLocaleString("es-CL")

  return (
    <MovementLookupProvider accounts={accounts} categories={allMonths || filters.from ? NO_USAGE : categories} closed={periodStatus(period, current) === "closed"}>
    <AppShell
      actions={
        <MonthNav
          period={period}
          current={current}
          cycleRange={cycleRange}
          onNavigate={goPeriod}
        />
      }
    >
      <div className="page-container">
        <div className="grid grid-cols-1 gap-6 pt-3 md:pt-5 xl:grid-cols-3 xl:gap-10">
          <div className="min-w-0 xl:col-start-3 xl:row-start-1">
            <aside
              aria-label="Filtrar movimientos"
              className="flex min-w-0 flex-col gap-3 xl:sticky xl:top-20 xl:gap-4"
            >
              <div>
                <h2 className="text-callout text-ink-2">
                  {cycleRange ? `Gastado en el ciclo de ${mes}` : `Gastado en ${mes}`}
                </h2>
                <p className="text-display font-semibold tracking-tight whitespace-nowrap">
                  {formatCLP(spent)}
                </p>
                <p className="mt-1 text-callout text-ink-2">
                  Recibido <span className="whitespace-nowrap">{formatCLP(received)}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <SearchField
                    value={values}
                    onChange={changeFilters}
                    inputId={SEARCH_INPUT_ID}
                    autoFocus={searching}
                    placeholder={searching && !filters.from && !filters.to ? "Buscar en todos los meses" : undefined}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setFiltersOpen(true)}
                  aria-haspopup="dialog"
                  aria-expanded={filtersOpen}
                  aria-label={
                    filterCount > 0 ? `Filtros, ${filterCount} ${filterCount === 1 ? "activo" : "activos"}` : "Filtros"
                  }
                  className={cn(
                    "px-3 xl:hidden",
                    filterCount > 0 && "bg-primary-soft text-primary hover:bg-primary-soft"
                  )}
                >
                  <SlidersHorizontal aria-hidden />
                  Filtros
                  {filterCount > 0 && <span>{filterCount}</span>}
                </Button>
              </div>
              <Segmented
                label="Tipo de movimiento"
                value={values.direction === "" ? "all" : values.direction}
                onChange={(d) =>
                  changeFilters({ ...values, direction: d === "all" ? "" : d })
                }
                options={DIRS}
                className="w-full"
              />
              <p aria-live="polite" className="text-callout text-ink-2">
                {totalLabel} {result.total === 1 ? "movimiento" : "movimientos"}
                {allMonths ? " en todos los meses" : hasFilters && " con tus filtros"}
              </p>
              <div className="hidden flex-col gap-4 xl:flex">
                <FilterControls {...filterProps} hideDirection />
              </div>
            </aside>
          </div>

          <section
            aria-label="Lista de movimientos"
            aria-busy={loading || undefined}
            className="flex min-w-0 flex-col transition-opacity duration-200 aria-busy:opacity-60 motion-reduce:transition-none xl:col-span-2 xl:col-start-1 xl:row-start-1"
          >
            {pending.length > 0 && (
              <MovementGroup
                title={periodStatus(period, current) === "closed" ? "Por conciliar" : "Por cobrar"}
                total={netTotal(pending)}
                txs={pending}
                onOpen={setDetailTx}
                className="mb-6"
              />
            )}
            {result.items.length === 0 ? (
              <div className="flex flex-col gap-1 py-6">
                <p className="text-title font-semibold">
                  {hasFilters
                    ? "Sin coincidencias"
                    : `No hay movimientos en ${mes}`}
                </p>
                <p className="text-callout text-ink-2">
                  {hasFilters
                    ? "Cambia la búsqueda, los filtros o el mes."
                    : "Aquí aparecerán los cargos que avise tu banco."}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-6">
                {groups.map((g, i) => (
                  <MovementGroup
                    key={g.key}
                    title={<time dateTime={g.key}>{g.header}</time>}
                    total={dayTotal(i)}
                    txs={g.txs}
                    onOpen={setDetailTx}
                  />
                ))}
              </div>
            )}

            {totalPages > 1 && (
              <nav
                aria-label="Paginación"
                className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-callout text-ink-2">
                  {result.items.length > 0
                    ? `${first}–${last} de ${totalLabel}`
                    : `${totalLabel} movimientos`}
                </p>
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <PageButton
                    href={result.page > 1 ? pageHref(result.page - 1) : null}
                  >
                    Anterior
                  </PageButton>
                  <span className="text-callout whitespace-nowrap text-ink-2">
                    {result.page} / {totalPages}
                  </span>
                  <PageButton
                    href={
                      result.page < totalPages
                        ? pageHref(result.page + 1)
                        : null
                    }
                  >
                    Siguiente
                  </PageButton>
                </div>
              </nav>
            )}
          </section>
        </div>
      </div>

      <ResponsiveModal
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filtros"
      >
        <div className="flex flex-col gap-4">
          <FilterControls {...filterProps} hideDirection />
        </div>
      </ResponsiveModal>

      <TransactionModal
        tx={detailTx}
        categories={categories}
        accounts={accounts}
        onOpenChange={(o) => !o && setDetailTx(null)}
      />
    </AppShell>
    </MovementLookupProvider>
  )
}

function MovementGroup({
  title,
  total,
  txs,
  onOpen,
  className,
}: {
  title: ReactNode
  total: number | null
  txs: TransactionDTO[]
  onOpen: (tx: TransactionDTO) => void
  className?: string
}) {
  return (
    <div className={className}>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-title font-semibold">{title}</h2>
        {total !== null && total !== 0 && (
          <span className="tabular text-callout whitespace-nowrap text-ink-2">
            {total > 0 ? "+" : "−"}
            {formatCLP(Math.abs(total))}
          </span>
        )}
      </div>
      <ul className="flex flex-col gap-1">
        {txs.map((tx) => (
          <li key={tx.id}>
            <MovementRow
              tx={tx}
              onOpen={onOpen}
              className="-mx-3 w-[calc(100%+1.5rem)] py-1"
            />
          </li>
        ))}
      </ul>
    </div>
  )
}

function PageButton({
  href,
  children,
}: {
  href: string | null
  children: ReactNode
}) {
  const className = "flex-1 px-2 sm:flex-none sm:px-4"
  if (!href)
    return (
      <Button variant="secondary" disabled className={className}>
        {children}
      </Button>
    )
  return (
    <Button asChild variant="secondary" className={className}>
      <Link href={href}>{children}</Link>
    </Button>
  )
}
