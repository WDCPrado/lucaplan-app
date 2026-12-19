import { todayKey } from "../../../arch/shared/today.ts"
import {
  formatMoney,
  formatLongDate,
  formatShortDateHeader,
} from "../../../lib/finance-format.ts"
import type { CurrencyCode } from "../../../arch/v1/domain/finance/money.ts"
import type {
  ReconcileInput,
  ReconciliationProposal,
  ReconciliationPreview,
} from "./http"

type Ambiguous = ReconciliationProposal["ambiguous"][number]
export type Decisions = {
  // Candidato elegido por fila, "otro", "agregar" u "omitir".
  rows: Record<number, string>
  // Id y fecha del aviso que se conserva, que ya no viene en la siguiente vista previa.
  kept: ReadonlyMap<string, string>
}

export function firstDecisions(proposal: ReconciliationProposal): Decisions {
  if (proposal.reconcileInput.retentions?.length)
    throw new Error(
      "Actualiza la página y vuelve a leer la cartola para revisar los avisos sin anularlos."
    )
  return {
    rows: {},
    kept: new Map(
      proposal.retentionNotices?.map(({ before }) => [before.id, before.date])
    ),
  }
}

// Una cuota o un pago de tarjeta van por su propio flujo: no se deciden aquí ni bloquean Aplicar.
export const needsDecision = (a: Ambiguous) =>
  a.reason === "transfer_kind" ||
  a.reason === "reversal_without_charge" ||
  (a.reason === "multiple_candidates" &&
    (a.candidates.length > 0 || a.addition !== null))

type DecisionOption = {
  value: string
  label: string
  detail: string
  taken?: boolean
}

// Un abono sin elegir desde el corte se sumaría de nuevo al saldo de la cartola.
// Solo se puede omitir si otra fila ya lo identificó o si no afecta la proyección.
function requiresCreditDecision(
  item: Ambiguous,
  assigned: ReadonlySet<string>,
  cutoffDay: string
) {
  return (
    item.reason === "transfer_kind" &&
    item.candidates.some((c) => c.date >= cutoffDay && !assigned.has(c.id))
  )
}

export function decisionOptions(
  item: Ambiguous,
  value: string | undefined,
  assigned: ReadonlySet<string>,
  cutoffDay: string
): DecisionOption[] {
  if (!needsDecision(item)) return []
  const options: DecisionOption[] = item.candidates.map((c) => ({
    value: c.id,
    label: c.description,
    taken: value !== c.id && assigned.has(c.id),
    detail: [
      item.transferOptions &&
        (KIND_LABEL[c.creditKind ?? c.internalKind ?? ""] ??
          "Abono registrado"),
      formatShortDateHeader(c.date),
      formatMoney(c.amount, c.currency as CurrencyCode),
    ]
      .filter(Boolean)
      .join(", "),
  }))
  if (item.transferOptions) {
    const newCredit = (kind: string) =>
      item.candidates.length ? `Otro abono como ${kind.toLowerCase()}` : kind
    options.push({
      value: "reimbursement",
      label: newCredit("Reembolso"),
      detail: "Devolución de un tercero",
    })
    if (item.transferOptions.ownTransfer)
      options.push({
        value: "ownTransfer",
        label: newCredit("Traspaso propio"),
        detail: "Entre mis cuentas",
      })
    if (item.transferOptions.income)
      options.push({
        value: "income",
        label: newCredit("Ingreso"),
        detail: item.transferOptions.income.incomeSourceId
          ? "Se vincula a un ingreso programado"
          : "Suma al ingreso del plan",
      })
  }
  if (item.addition) {
    options.push(
      item.reason === "reversal_without_charge"
        ? {
            value: "agregar",
            label: "Agregar como reverso",
            detail: "Se agrega el abono sin anular un cargo",
          }
        : {
            value: "otro",
            label: "Agregar como movimiento nuevo",
            detail: "Se conserva lo que ya está registrado",
          }
    )
  }
  const others = new Set(assigned)
  if (value) others.delete(value)
  if (requiresCreditDecision(item, others, cutoffDay)) return options
  options.push({
    value: "omitir",
    label: "Omitir fila",
    detail: "Queda fuera de esta conciliación",
  })
  return options
}

const KIND_LABEL: Record<string, string> = {
  income: "Ingreso",
  reimbursement: "Reembolso",
  reversal: "Reverso",
  overdraft_draw: "Uso de línea",
  overdraft_payment: "Pago de línea",
  own_transfer: "Traspaso propio",
  card_payment: "Pago de tarjeta",
}

const RECURRING_LABEL = "Se vincula a un pago recurrente"

export function additionDetail(a: ReconciliationPreview["additions"][number]) {
  if (a.reversalOfId) {
    const charge = a.reversedCharge
    return charge
      ? `Reverso. Se anula el cargo de ${charge.description} del ${formatLongDate(charge.date)} por ${formatMoney(charge.amount, charge.currency as CurrencyCode)}`
      : "Reverso. Se anula el cargo vinculado"
  }
  if (a.recurringTemplateId) return RECURRING_LABEL
  return KIND_LABEL[a.creditKind ?? a.internalKind ?? ""] ?? "Cargo"
}

export function correctionDetail({
  before,
  after,
}: ReconciliationPreview["corrections"][number]) {
  const details = []
  if (before.date !== after.date)
    details.push(
      `Fecha ${formatShortDateHeader(before.date)} → ${formatShortDateHeader(after.date)}`
    )
  if (after.recurringTemplateId) details.push(RECURRING_LABEL)
  return details.join(". ")
}

// La entrada propuesta (sin accountId, que va en la URL) más lo decidido en «Por decidir».
export function withDecisions(
  proposal: ReconciliationProposal,
  decisions: Decisions
): ReconcileInput {
  const { accountId, excludedSameDayIds, ...input } = proposal.reconcileInput
  void accountId
  const additions = [...input.additions]
  const corrections = [...input.corrections]
  const includedSameDayIds = [...input.includedSameDayIds]
  const excluded = new Set(excludedSameDayIds ?? [])
  const picked = new Set<string>()
  const cutoffDay = todayKey(new Date(input.snapshotAt))
  for (const a of proposal.ambiguous) {
    const pick = decisions.rows[a.rowIndex]
    const row = proposal.rows.find((r) => r.rowIndex === a.rowIndex)
    if (!row || pick === undefined || pick === "omitir") continue
    // «Es otro movimiento» / «Agregar como reverso»: el alta viene lista del servidor.
    if (
      a.transferOptions &&
      (pick === "reimbursement" || pick === "ownTransfer" || pick === "income")
    ) {
      const addition = a.transferOptions[pick]
      if (addition) additions.push(addition)
      continue
    }
    if (pick === "otro" || pick === "agregar") {
      if (a.addition) additions.push(a.addition)
      continue
    }
    const c = a.candidates.find((x) => x.id === pick)
    if (!c) continue
    picked.add(c.id)
    // Un abono existente se empareja. Solo al elegir un cargo se lo anula.
    if (row.kind === "reversal" && c.direction !== "credit" && a.addition) {
      additions.push({ ...a.addition, reversalOfId: c.id })
      excluded.delete(c.id)
      continue
    }
    // Elegido con otro importe, moneda o fecha: se corrige con los datos de la cartola.
    if (
      c.origin === "receipt" ||
      c.amount !== row.amount ||
      c.currency !== row.currency ||
      c.date !== row.date
    )
      corrections.push({
        transactionId: c.id,
        date: row.date,
        description: c.description,
        amount: row.amount,
        currency: row.currency,
        categoryId: c.categoryId,
        ...(c.recurringOnly &&
        (c.amount !== row.amount || c.currency !== row.currency)
          ? { settleRecurringCharge: true }
          : {}),
        evidence: `Fila ${row.rowIndex + 1} de la cartola: ${row.description}`,
      })
    // Queda con fecha del corte (par exacto o corregido a la fila): el documento ya lo incluye.
    if (row.date === cutoffDay && !includedSameDayIds.includes(c.id))
      includedSameDayIds.push(c.id)
  }
  // Una decisión posterior puede liberar un abono que estaba elegido en otra fila.
  for (const item of proposal.ambiguous)
    if (
      decisions.rows[item.rowIndex] === "omitir" &&
      requiresCreditDecision(item, picked, cutoffDay)
    )
      throw new Error(
        `Revisa la fila ${item.rowIndex + 1}. Elige el abono registrado o indica que es otro movimiento.`
      )

  // Candidato del día del corte que nadie eligió: el documento no lo incluye (posterior al corte).
  for (const a of proposal.ambiguous)
    for (const c of a.candidates)
      if (
        c.date === cutoffDay &&
        !picked.has(c.id) &&
        !includedSameDayIds.includes(c.id)
      )
        excluded.add(c.id)
  // Solo un aviso conservado del día del corte se reproyecta. Al volver a marcarlo,
  // reconstruimos la entrada original con su evidencia, sin arrastrar la exclusión.
  const notices =
    proposal.retentionNotices?.map(({ before, evidence }) => ({
      transactionId: before.id,
      evidence,
    })) ?? input.retentions
  const retentions = notices?.filter(({ transactionId }) => {
    if (!decisions.kept.has(transactionId)) return true
    if (decisions.kept.get(transactionId) === cutoffDay)
      excluded.add(transactionId)
    return false
  })
  for (const id of picked) excluded.delete(id)
  for (const id of includedSameDayIds) excluded.delete(id)
  for (const r of retentions ?? []) excluded.delete(r.transactionId)
  return {
    ...input,
    additions,
    corrections,
    includedSameDayIds: includedSameDayIds.filter(
      (id) => !additions.some((a) => a.reversalOfId === id)
    ),
    ...(retentions && { retentions }),
    ...(excluded.size ? { excludedSameDayIds: [...excluded] } : {}),
  }
}
