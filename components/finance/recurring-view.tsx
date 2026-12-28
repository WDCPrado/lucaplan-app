"use client"

import { useState } from "react"
import { ArrowUpRight, Check } from "lucide-react"

import { cn } from "@/lib/utils"
import { linkHost } from "@/lib/schemas/recurring-url"
import { currentPeriod, formatAmounts, formatCLP } from "@/lib/finance-format"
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
import type { PeriodCommitmentsDTO } from "@/arch/v1/application/finance-use-cases/plan-period-use-case"

const PERIODICITY_LABEL: Record<string, string> = {
  monthly: "Mensual",
  biweekly: "Quincenal",
  yearly: "Anual",
}

// "Cobra el 20 ago" / "Cobra hoy" / "Cobra mañana": una fecha suelta obliga a calcular mentalmente
// cuán cerca está; la referencia relativa no.
function nextChargeLabel(iso: string): string {
  const date = new Date(iso)
  // La fecha viene de un @db.Date (medianoche UTC): se lee en UTC. `today` es un instante real:
  // se lee en local, que es el día que el usuario tiene en su calendario.
  const dueDay = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  )
  const t = currentPeriod()
  const todayDay = Date.UTC(t.year, t.month - 1, t.day)
  const days = Math.round((dueDay - todayDay) / 86_400_000)
  if (days === 0) return "Cobra hoy"
  if (days === 1) return "Cobra mañana"
  return `Cobra el ${date.toLocaleDateString("es-CL", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })}`
}

// "25 ago 2027": el año va SIEMPRE, porque el error típico al fijar el término es equivocarse de
// año y con "25 ago" no hay forma de notarlo.
function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-CL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC", // @db.Date es medianoche UTC: en local (Chile) mostraría el día anterior
  })
}

// Pantalla Recurrentes: lo que ya está comprometido cada mes, en dos tarjetas (Recurrentes y
// Cuotas), apiladas en móvil y lado a lado desde xl.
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
  // Lo que estas plantillas comprometen en un período completo: responde "¿cuánto de mi
  // presupuesto ya está tomado antes de gastar nada?".
  const committed = active.reduce((sum, t) => sum + t.baseAmount, 0)

  function edit(t: RecurringDTO) {
    setEditing(t)
    setOpen(true)
  }

  return (
    <AppShell>
      <div className="page-container">
        <div className="grid items-start gap-7 pt-3 md:pt-5 xl:grid-cols-2 xl:gap-x-[5%]">
          {/* Sin botón "Nuevo": una recurrente solo nace de un movimiento (el use case rechaza el
              alta suelta). */}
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
                {[
                  { label: `Por cobrar ${periodName}`, amounts: commitments.recurringPending },
                  { label: "Sin cobro de períodos anteriores", amounts: commitments.recurringBefore },
                ].map(({ label, amounts }) => amounts.length > 0 && (
                  <p
                    key={label}
                    className="flex flex-wrap items-baseline justify-between gap-x-3 text-callout text-ink-2"
                  >
                    {label}
                    <span className="font-semibold text-committed">
                      {formatAmounts(amounts)}
                    </span>
                  </p>
                ))}

                {active.length > 0 && (
                  <ul className="flex flex-col gap-1">
                    {active.map((t) => (
                      <RecurringRow
                        key={t.id}
                        template={t}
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

      {/* `key` por plantilla: el formulario guarda sus campos en useState, así que hay que
          remontarlo al cambiar de plantilla (o quedaría con los valores del anterior). */}
      {open && editing && (
        <RecurringModal
          key={editing.id}
          open
          onOpenChange={setOpen}
          accounts={accounts}
          categories={categories}
          template={editing}
        />
      )}
    </AppShell>
  )
}

// Subgrupo de la lista (Pausadas, Finalizadas): un <details> nativo con su cuenta; la altura se
// anima desde globals.css y el chevron gira con [open].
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
  onEdit,
}: {
  template: RecurringDTO
  onEdit: () => void
}) {
  const inactive = !t.isActive || t.hasEnded
  const periodicity =
    t.periodicity === "monthly"
      ? null
      : (PERIODICITY_LABEL[t.periodicity] ?? t.periodicity)
  // Pagado del mes = el cargo real ya llegó; manda sobre el "Cobra el …". Pausada: nada.
  const status = t.hasEnded
    ? `Terminó el ${shortDate(t.endDate!)}`
    : t.isActive && !t.currentPeriodPaid
      ? t.possiblePayment
        ? "Posible pago"
        : nextChargeLabel(t.nextExecution)
      : null
  return (
    <li>
      <ListRow
        onClick={onEdit}
        className={cn(
          "gap-2 rounded-none sm:gap-3",
          // En 320 px el enlace ocupa el espacio del icono decorativo.
          t.url && "max-[23rem]:[&>span:first-of-type]:hidden"
        )}
        // Decorativo: atenuarlo marca la fila inactiva sin tocar el contraste del texto.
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
        // El portal de pago va dentro de la fila: tocarlo abre el portal sin abrir el modal.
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
        // Pausada o finalizada: el monto en tinta 3 (ya no compromete el mes).
        value={
          <span className={cn(inactive && "text-ink-3")}>
            {formatCLP(t.baseAmount)}
          </span>
        }
        valueNote={
          t.currentPeriodPaid && !t.hasEnded && t.isActive ? (
            <span className="flex items-center gap-1 text-success">
              <Check aria-hidden className="size-3.5" />
              Pagado
            </span>
          ) : (
            status && (
              <span className="block max-w-24 text-wrap sm:max-w-none">
                {status}
              </span>
            )
          )
        }
      />
    </li>
  )
}

// Sin alta a mano: la clave con la que se reconoce el cargo sale del cargo real, así que el único
// camino es desde un movimiento.
function EmptyState() {
  return (
    <p className="text-callout text-ink-2">
      Abre un movimiento y elige{" "}
      <strong className="font-semibold">Hacer recurrente</strong>.
    </p>
  )
}
