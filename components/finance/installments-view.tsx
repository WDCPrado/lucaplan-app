"use client"

import { useState } from "react"
import { Check, CircleQuestionMark, Plus } from "lucide-react"

import { installmentsDue, isItemSettled } from "@/lib/plan-bars"
import { cn } from "@/lib/utils"
import { formatAmounts, formatMoney } from "@/lib/finance-format"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import { CategoryIcon } from "./category-icons"
import {
  Chevron,
  IconTile,
  KeyLine,
  ListRow,
  InstallmentBar,
  SectionAction,
  SectionCard,
} from "./blocks"
import { InstallmentModal } from "./installment-modal"
import { InstallmentPlanModal } from "./installment-plan-modal"
import { Button } from "@/components/ui/button"
import { ResponsivePopover } from "@/components/ui/responsive-modal"
import type {
  AccountDTO,
  CategoryDTO,
  InstallmentPlanDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"
import type { PeriodCommitmentsDTO } from "@/arch/v1/application/finance-use-cases/plan-period-use-case"
import { inPeriod, type PeriodRange } from "@/arch/shared/billing-cycle"

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-CL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC", // @db.Date es medianoche UTC: en local (Chile) mostraría el día anterior
  })
}

function currentItem(p: InstallmentPlanDTO, range: PeriodRange) {
  const inRange = p.items.filter((i) => inPeriod(i.dueDate, range))
  return (
    inRange.find((i) => !isItemSettled(i)) ??
    inRange[0] ??
    p.items.find((i) => !isItemSettled(i))
  )
}

// Tarjeta "Cuotas" de la pantalla Recurrentes. El AppShell y la sesión son de la página que la
// contiene.
export function InstallmentsSection({
  plans,
  accounts,
  categories,
  commitments,
  periodName,
}: {
  plans: InstallmentPlanDTO[]
  commitments: PeriodCommitmentsDTO
  periodName: string
  accounts: AccountDTO[]
  categories: CategoryDTO[]
}) {
  const [creating, setCreating] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  // Derivado de las props frescas (no un snapshot en estado): tras una mutación del modal +
  // router.refresh(), el detalle muestra el plan actualizado, no el de cuando se abrió.
  const detail = detailId
    ? (plans.find((p) => p.id === detailId) ?? null)
    : null

  const active = plans.filter((p) => p.completedAt === null)
  const done = plans.filter((p) => p.completedAt !== null)

  return (
    // scroll-mt: los enlaces a /recurring#cuotas no quedan bajo el header fijo.
    <SectionCard
      id="cuotas"
      className="scroll-mt-24"
      title="Cuotas"
      help={plans.length > 0 && <TotalDetail commitments={commitments} />}
      // Crear un plan es la acción de la tarjeta. Vacía, el CTA es el del empty state.
      action={
        plans.length > 0 && (
          <SectionAction onClick={() => setCreating(true)}>
            <Plus aria-hidden /> Nuevo crédito
          </SectionAction>
        )
      }
      keyLine={
        plans.length > 0 && (
          <KeyLine
            className="mb-1 text-screen-title"
            value={formatAmounts(commitments.installments)}
            note={periodName}
          />
        )
      }
    >
      {plans.length === 0 ? (
        <EmptyState onCreate={() => setCreating(true)} />
      ) : (
        <div className="flex flex-col gap-4">
          {/* Lo que falta pagar en total: deuda, no caja. */}
          <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-callout">
            <span className="text-ink-2">Deuda pendiente</span>
            <span className="font-semibold whitespace-nowrap">
              {formatAmounts(commitments.debt)}
            </span>
          </p>

          {active.length > 0 && (
            <ul className="flex flex-col gap-1">
              {active.map((p) => (
                <PlanRow key={p.id} plan={p} range={commitments.range} onOpen={() => setDetailId(p.id)} />
              ))}
            </ul>
          )}
          {done.length > 0 && (
            <details className="group">
              <summary className="press -mx-2 flex min-h-11 cursor-pointer list-none items-center gap-2 px-2 text-callout font-semibold text-ink-2 hover:bg-secondary [&::-webkit-details-marker]:hidden">
                <span className="flex-1">
                  Pagadas{" "}
                  <span className="font-normal text-ink-3">
                    ({done.length})
                  </span>
                </span>
                <Chevron className="group-open:rotate-180" />
              </summary>
              <ul className="mt-1 flex flex-col gap-1">
                {done.map((p) => (
                  <PlanRow
                    key={p.id}
                    plan={p}
                    range={commitments.range}
                    onOpen={() => setDetailId(p.id)}
                  />
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {creating && (
        <InstallmentModal
          open
          onOpenChange={setCreating}
          accounts={accounts}
          categories={categories}
          kind="loan"
        />
      )}
      {detail && (
        <InstallmentPlanModal
          key={detail.id}
          open
          onOpenChange={(o) => !o && setDetailId(null)}
          plan={detail}
          range={commitments.range}
        />
      )}
    </SectionCard>
  )
}

function TotalDetail({ commitments }: { commitments: PeriodCommitmentsDTO }) {
  const [open, setOpen] = useState(false)
  const { projected, billedBefore, overdueBefore } = commitments
  if (projected.length + billedBefore.length + overdueBefore.length === 0) return null
  return (
    <ResponsivePopover
      open={open}
      onOpenChange={setOpen}
      title="Detalle de Cuotas"
      className="w-96"
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Ver detalle de Cuotas"
          className="size-11 text-ink-3"
        >
          <CircleQuestionMark aria-hidden className="size-5" />
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <SummaryGroup title="Incluido en el total" show={projected.length > 0}>
          <SummaryLine label="Proyectado, sin compra confirmada" amounts={projected} />
        </SummaryGroup>
        <SummaryGroup title="De períodos anteriores, no incluido" show={billedBefore.length + overdueBefore.length > 0}>
          <SummaryLine label="Facturado, por conciliar" amounts={billedBefore} />
          <SummaryLine label="Atrasado" amounts={overdueBefore} className="text-destructive" />
        </SummaryGroup>
      </div>
    </ResponsivePopover>
  )
}

function SummaryGroup({
  title,
  show,
  children,
}: {
  title: string
  show: boolean
  children: React.ReactNode
}) {
  if (!show) return null
  return (
    <div className="flex flex-col gap-1">
      <p className="text-callout font-semibold">{title}</p>
      {children}
    </div>
  )
}

function SummaryLine({
  label,
  amounts,
  className,
}: {
  label: string
  amounts: PeriodCommitmentsDTO["installments"]
  className?: string
}) {
  if (amounts.length === 0) return null
  return (
    <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-callout">
      <span className="text-ink-2">{label}</span>
      <span className={cn("font-semibold whitespace-nowrap", className)}>
        {formatAmounts(amounts)}
      </span>
    </p>
  )
}

function PlanRow({
  plan: p,
  range,
  onOpen,
}: {
  plan: InstallmentPlanDTO
  range: PeriodRange
  onOpen: () => void
}) {
  const completed = p.completedAt !== null
  const item = currentItem(p, range)
  const periodPaid = !completed && !!item && isItemSettled(item)
  const count = (status: "overdue" | "billed") =>
    completed ? 0 : p.items.filter((i) => i.status === status).length
  const overdue = count("overdue")
  const billed = count("billed")

  // Nombre y avance (4/12 con su barra) a la izquierda; la cuota del mes y su estado a la derecha.
  return (
    <li>
      <ListRow
        onClick={onOpen}
        className="gap-2 rounded-none sm:gap-3"
        icon={
          <IconTile
            color={p.categoryColor ?? undefined}
            className={cn(completed && "opacity-50")}
          >
            <CategoryIcon icon={p.categoryIcon} size={18} />
          </IconTile>
        }
        title={p.projected ? `${p.description} · Proyectada` : p.description}
        meta={
          completed ? (
            <span className="text-caption">{p.installmentsCount} cuotas</span>
          ) : (
            <span className="flex w-full min-w-0 items-center gap-2 text-caption">
              <span className="shrink-0">
                {p.settledCount}/{p.installmentsCount}
                <span className="sr-only"> cuotas pagadas</span>
              </span>
              {p.installmentsCount > 0 && (
                <InstallmentBar
                  className="max-w-44 flex-1"
                  paid={p.settledCount}
                  due={installmentsDue(p, range)}
                  total={p.installmentsCount}
                />
              )}
            </span>
          )
        }
        value={
          <span className={cn(completed && "text-ink-3")}>
            {formatMoney(
              completed ? p.totalAmount : item ? (item.paidAmount ?? item.amount) : p.outstanding,
              p.currency as CurrencyCode
            )}
          </span>
        }
        valueNote={
          !completed &&
          (p.projected ? "Sin compra confirmada" : overdue > 0 ? (
            <span className="font-semibold text-destructive">
              {overdue > 1 ? `${overdue} atrasadas` : item?.status === "overdue" ? "Atrasada" : "1 atrasada"}
            </span>
          ) : billed > 0 ? (
            billed === 1 && item?.status === "billed" ? "Por conciliar" : `${billed} por conciliar`
          ) : periodPaid ? (
            <span className="flex items-center gap-1 text-success">
              <Check aria-hidden className="size-3.5" />
              Pagada
            </span>
          ) : (
            p.nextDueDate && `${p.kind === "card" ? "Se factura" : "Vence"} ${shortDate(p.nextDueDate)}`
          ))
        }
      />
    </li>
  )
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-callout text-ink-2">Aún no tienes cuotas.</p>
      <Button type="button" onClick={onCreate} className="min-h-11">
        <Plus aria-hidden className="size-4" />
        Registrar un crédito
      </Button>
    </div>
  )
}
