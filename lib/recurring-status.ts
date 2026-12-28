import { inPeriod, type PeriodRange } from "../arch/shared/billing-cycle.ts"
import type { RecurringDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import type { RecurringPeriodDTO } from "@/arch/v1/application/finance-use-cases/plan-period-use-case"

function relativeDay(day: string, today: string): string {
  const days = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000)
  if (days === 0) return "hoy"
  if (days === 1) return "mañana"
  return shortDay(day)
}

function shortDay(day: string): string {
  return new Date(day).toLocaleDateString("es-CL", { day: "numeric", month: "short", timeZone: "UTC" }).replaceAll(" ", "\u00a0")
}

export function recurringStatusLabel(
  status: RecurringPeriodDTO | undefined,
  range: PeriodRange,
  periodName: string,
  today: string
): { paid: boolean; text: string } {
  if (!status || status.total === 0) return { paid: false, text: `Sin cobro ${periodName}` }
  const { total, paid, nextPending, lastCharge } = status
  if (nextPending) {
    const when = relativeDay(nextPending, today)
    if (paid > 0) return { paid: false, text: `${paid} de ${total} cobrados · ${when}` }
    return { paid: false, text: `${total > 1 ? `${total} pendientes` : "Pendiente"} · ${when}` }
  }
  if (total > 1) return { paid: true, text: `${total} cobrados ${periodName}` }
  return {
    paid: true,
    text: lastCharge && !inPeriod(lastCharge, range) ? `Cobrado el ${shortDay(lastCharge)}` : `Cobrado ${periodName}`,
  }
}

export function recurringActionNote(
  t: Pick<RecurringDTO, "currentExecution" | "currentPeriodPaid" | "currentPeriodPaidManually">,
  status: RecurringPeriodDTO | undefined,
  range: PeriodRange,
  text: string
): string {
  const day = t.currentExecution?.slice(0, 10)
  const hasActions = !t.currentPeriodPaid || t.currentPeriodPaidManually
  const shown = t.currentPeriodPaid
    ? !!day && inPeriod(day, range) && status?.total === 1 && status.paid === 1
    : status?.nextPending === day
  return day && hasActions && !shown ? `${text}. Las acciones son para el cobro del ${shortDay(day)}.` : text
}
