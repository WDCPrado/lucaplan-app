"use client"

import { useState } from "react"
import { Check, Plus } from "lucide-react"

import { cn } from "@/lib/utils"
import { currentPeriod, formatCLP } from "@/lib/finance-format"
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
import type {
  AccountDTO,
  CategoryDTO,
  InstallmentPlanDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-CL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC", // @db.Date es medianoche UTC: en local (Chile) mostraría el día anterior
  })
}

function isThisMonth(iso: string): boolean {
  const d = new Date(iso)
  const t = currentPeriod()
  return d.getUTCFullYear() === t.year && d.getUTCMonth() + 1 === t.month
}

// Cuota vigente del plan: la del próximo vencimiento. Es el monto que golpea el mes, que es lo
// que se pregunta acá; el total del plan se paga en meses que ya no son este.
function currentItem(p: InstallmentPlanDTO) {
  return (
    p.items.find((i) => i.dueDate === p.nextDueDate) ??
    p.items.find((i) => i.status === "upcoming" || i.status === "overdue")
  )
}

// ¿La cuota que vence este mes ya está saldada (pagada o registrada antes de la conexión)?
function thisMonthSettled(p: InstallmentPlanDTO): boolean {
  const item = p.items.find((i) => isThisMonth(i.dueDate))
  return !!item && (item.status === "paid" || item.status === "outside_app")
}

// Tarjeta "Cuotas" de la pantalla Recurrentes. El AppShell y la sesión son de la página que la
// contiene.
export function InstallmentsSection({
  plans,
  accounts,
  categories,
}: {
  plans: InstallmentPlanDTO[]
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
  // Lo que falta pagar en total: la pregunta que trae a alguien a esta sección.
  const debt = active.filter(p => !p.projected).reduce((sum, p) => sum + p.outstanding, 0)
  // Lo que cargan las cuotas ESTE mes: el dato que se compara contra el presupuesto.
  const monthTotal = active.reduce(
    (sum, p) =>
      sum +
      p.items
        .filter((i) => isThisMonth(i.dueDate))
        .reduce((s, i) => s + (i.paidAmount ?? i.amount), 0),
    0
  )

  return (
    // scroll-mt: los enlaces a /recurring#cuotas no quedan bajo el header fijo.
    <SectionCard
      id="cuotas"
      className="scroll-mt-24"
      title="Cuotas"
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
            value={formatCLP(monthTotal)}
            note="este mes"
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
              {formatCLP(debt)}
            </span>
          </p>

          {active.length > 0 && (
            <ul className="flex flex-col gap-1">
              {active.map((p) => (
                <PlanRow key={p.id} plan={p} onOpen={() => setDetailId(p.id)} />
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
        />
      )}
    </SectionCard>
  )
}

function PlanRow({
  plan: p,
  onOpen,
}: {
  plan: InstallmentPlanDTO
  onOpen: () => void
}) {
  const completed = p.completedAt !== null
  const item = currentItem(p)
  const monthPaid = !completed && thisMonthSettled(p)
  const overdue = completed
    ? 0
    : p.items.filter((i) => i.status === "overdue").length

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
                  due={p.projected || monthPaid ? 0 : Math.max(1, overdue)}
                  total={p.installmentsCount}
                  label={`Cuotas pagadas de ${p.description}`}
                />
              )}
            </span>
          )
        }
        value={
          <span className={cn(completed && "text-ink-3")}>
            {formatCLP(
              completed ? p.totalAmount : item ? item.amount : p.outstanding
            )}
          </span>
        }
        valueNote={
          !completed &&
          (p.projected ? "Sin compra confirmada" : overdue > 0 ? (
            <span className="font-semibold text-destructive">
              {overdue === 1 ? "Atrasada" : `${overdue} atrasadas`}
            </span>
          ) : monthPaid ? (
            <span className="flex items-center gap-1 text-success">
              <Check aria-hidden className="size-3.5" />
              Pagada
            </span>
          ) : (
            p.nextDueDate && `Vence ${shortDate(p.nextDueDate)}`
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
