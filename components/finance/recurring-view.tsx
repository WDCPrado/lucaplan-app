"use client"

import { useState } from "react"
import { ArrowUpRight, Check } from "lucide-react"

import { cn } from "@/lib/utils"
import { linkHost } from "@/lib/schemas/recurring-url"
import { formatAmounts, formatCLP, todayKey } from "@/lib/finance-format"
import { recurringActionNote, recurringStatusLabel } from "@/lib/recurring-status"
import { AppShell } from "./app-shell"
import { Chevron, IconTile, KeyLine, ListRow, SectionCard } from "./blocks"
import { CategoryIcon } from "./category-icons"
import { RecurringModal } from "./recurring-modal"
import { InstallmentsSection } from "./installments-view"
import type {
  AccountDTO,
  CategoryDTO,
  InstallmentPlanDTO,
  RecurringDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"
import { inPeriod } from "@/arch/shared/billing-cycle"
import type { PeriodCommitmentsDTO } from "@/arch/v1/application/finance-use-cases/plan-period-use-case"

const PERIODICITY_LABEL: Record<string, string> = {
  monthly: "Mensual",
  biweekly: "Quincenal",
  yearly: "Anual",
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-CL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

export function RecurringView({
  templates,
  plans,
  accounts,
  categories,
  commitments,
  periodName,
}: {
  commitments: PeriodCommitmentsDTO
  periodName: string
  templates: RecurringDTO[]
  plans: InstallmentPlanDTO[]
  accounts: AccountDTO[]
  categories: CategoryDTO[]
}) {
  const [editing, setEditing] = useState<RecurringDTO | null>(null)
  const [open, setOpen] = useState(false)

  const ended = templates.filter((t) => t.hasEnded)
  const active = templates.filter((t) => t.isActive && !t.hasEnded)
  const paused = templates.filter((t) => !t.isActive && !t.hasEnded)
  const committed = active.reduce((sum, t) => sum + t.baseAmount, 0)

  const statusOf = (t: RecurringDTO) =>
    recurringStatusLabel(commitments.recurring[t.id], commitments.range, periodName, todayKey())
  const rowStatus = (t: RecurringDTO) => {
    const status = statusOf(t)
    const possible = t.possiblePayment && !status.paid && !!t.currentExecution &&
      inPeriod(t.currentExecution, commitments.range)
    return possible ? { paid: false, text: "Posible pago" } : status
  }

  function edit(t: RecurringDTO) {
    setEditing(t)
    setOpen(true)
  }

  return (
    <AppShell>
      <div className="page-container">
        <div className="grid items-start gap-7 pt-3 md:pt-5 xl:grid-cols-2 xl:gap-x-[5%]">
          <SectionCard
            title="Recurrentes"
            keyLine={
              templates.length > 0 && (
                <KeyLine
                  className="mb-1 text-screen-title"
                  value={formatCLP(committed)}
                  note="comprometido al mes"
                />
              )
            }
          >
            {templates.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="flex flex-col gap-4">
                {commitments.recurringPending.length > 0 && (
                  <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-callout text-ink-2">
                    Por cobrar {periodName}
                    <span className="font-semibold text-committed">
                      {formatAmounts(commitments.recurringPending)}
                    </span>
                  </p>
                )}

                {active.length > 0 && (
                  <ul className="flex flex-col gap-1">
                    {active.map((t) => (
                      <RecurringRow
                        key={t.id}
                        template={t}
                        status={rowStatus(t)}
                        onEdit={() => edit(t)}
                      />
                    ))}
                  </ul>
                )}

                {paused.length > 0 && (
                  <RecurringGroup
                    title="Pausadas"
                    count={paused.length}
                    defaultOpen
                  >
                    {paused.map((t) => (
                      <RecurringRow
                        key={t.id}
                        template={t}
                        status={rowStatus(t)}
                        onEdit={() => edit(t)}
                      />
                    ))}
                  </RecurringGroup>
                )}

                {ended.length > 0 && (
                  <RecurringGroup title="Finalizadas" count={ended.length}>
                    {ended.map((t) => (
                      <RecurringRow
                        key={t.id}
                        template={t}
                        status={rowStatus(t)}
                        onEdit={() => edit(t)}
                      />
                    ))}
                  </RecurringGroup>
                )}
              </div>
            )}
          </SectionCard>

          <InstallmentsSection
            plans={plans}
            accounts={accounts}
            categories={categories}
            commitments={commitments}
            periodName={periodName}
          />
        </div>
      </div>

      {open && editing && (
        <RecurringModal
          key={editing.id}
          open
          onOpenChange={setOpen}
          accounts={accounts}
          categories={categories}
          template={editing}
          periodNote={recurringActionNote(editing, commitments.recurring[editing.id], commitments.range, statusOf(editing).text)}
        />
      )}
    </AppShell>
  )
}

function RecurringGroup({
  title,
  count,
  defaultOpen = false,
  children,
}: {
  title: string
  count: number
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  return (
    <details open={defaultOpen} className="group">
      <summary className="press -mx-2 flex min-h-11 cursor-pointer list-none items-center gap-2 px-2 text-callout font-semibold text-ink-2 hover:bg-secondary [&::-webkit-details-marker]:hidden">
        <span className="flex-1">
          {title} <span className="font-normal text-ink-3">({count})</span>
        </span>
        <Chevron className="group-open:rotate-180" />
      </summary>
      <ul className="mt-2 flex flex-col gap-1">{children}</ul>
    </details>
  )
}

function RecurringRow({
  template: t,
  status: period,
  onEdit,
}: {
  template: RecurringDTO
  status: { paid: boolean; text: string }
  onEdit: () => void
}) {
  const inactive = !t.isActive || t.hasEnded
  const periodicity =
    t.periodicity === "monthly"
      ? null
      : (PERIODICITY_LABEL[t.periodicity] ?? t.periodicity)
  const status = t.hasEnded
    ? `Terminó el ${shortDate(t.endDate!)}`
    : !t.isActive
      ? null
      : period.text
  return (
    <li>
      <ListRow
        onClick={onEdit}
        className={cn(
          "gap-2 rounded-none sm:gap-3",
          t.url && "max-[23rem]:[&>span:first-of-type]:hidden"
        )}
        icon={
          <span aria-hidden className={cn(inactive && "opacity-50")}>
            <IconTile color={t.categoryColor ?? undefined}>
              <CategoryIcon icon={t.categoryIcon} size={18} />
            </IconTile>
          </span>
        }
        title={t.label}
        meta={
          <>
            <span className="truncate text-caption">{t.categoryName}</span>
            {periodicity && <span className="text-caption">{periodicity}</span>}
            {t.endDate && !t.hasEnded && (
              <span className="text-caption">Hasta {shortDate(t.endDate)}</span>
            )}
          </>
        }
        aside={
          t.url && (
            <a
              href={t.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Abrir ${linkHost(t.url)} para pagar ${t.label} en otra pestaña`}
              title={linkHost(t.url)}
              className="press flex min-h-11 max-w-32 min-w-11 items-center justify-center gap-1 text-caption text-primary hover:underline"
            >
              <span aria-hidden className="truncate max-sm:hidden">
                {linkHost(t.url)}
              </span>
              <ArrowUpRight aria-hidden className="size-4 shrink-0" />
            </a>
          )
        }
        value={
          <span className={cn(inactive && "text-ink-3")}>
            {formatCLP(t.baseAmount)}
          </span>
        }
        valueNote={
          period.paid && !inactive ? (
            <span className="flex items-center gap-1 text-success">
              <Check aria-hidden className="size-3.5" />
              {status}
            </span>
          ) : (
            status && (
              <span className="block max-w-32 text-wrap sm:max-w-none">
                {status}
              </span>
            )
          )
        }
      />
    </li>
  )
}

function EmptyState() {
  return (
    <p className="text-callout text-ink-2">
      Abre un movimiento y elige{" "}
      <strong className="font-semibold">Hacer recurrente</strong>.
    </p>
  )
}
