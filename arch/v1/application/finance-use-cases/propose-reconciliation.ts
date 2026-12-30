import { todayKey } from "../../../shared/today.ts"
import { NotOwnerError } from "../../domain/finance/finance.domain.ts"
import {
  canReconcileCorrection,
  isDuplicateAddition,
  needsTransferReview,
  isReconciliationDuplicate,
  STATEMENT_PAIR_DAYS as PAIR_DAYS,
  normalizeMerchant,
  withThirdPartyAsBankMovements,
  type BankReconciliationStore,
  type ReconciliationMovement,
  type ReconciliationState,
  type StatementRowKind,
} from "../../domain/finance/bank-reconciliation.domain.ts"
import { equivalentBankText } from "../../domain/finance/bank-text.ts"
import { normalizeMovementText } from "../../domain/finance/categorization-learning.domain.ts"
import { nearestOccurrence } from "../../domain/finance/income-source.domain.ts"
import type {
  BankReconciliationInput,
  ReconciliationProposal,
  ReconciliationSkipped,
  StatementDocument,
} from "../../../../lib/schemas/bank-reconciliation.ts"

const DAY = 86_400_000
const REVERSAL_DAYS = 30
const INCOME_AMOUNT_TOLERANCE = 0.15
const daysApart = (a: string, b: string) =>
  Math.abs(Date.parse(a) - Date.parse(b)) / DAY
const cap = (text: string) => text.slice(0, 2000)

type Addition = BankReconciliationInput["additions"][number]
type Ambiguous = ReconciliationProposal["ambiguous"][number]

const ADDITION_KIND: Partial<
  Record<StatementRowKind, Pick<Addition, "isInternal" | "creditKind" | "internalKind">>
> = {
  purchase: { isInternal: false },
  fee: { isInternal: false },
  income: { isInternal: false, creditKind: "income" },
  reimbursement: { isInternal: false, creditKind: "reimbursement" },
  reversal: { isInternal: false, creditKind: "reversal" },
  overdraft_draw: { isInternal: true, internalKind: "overdraft_draw" },
  overdraft_payment: { isInternal: true, internalKind: "overdraft_payment" },
  own_transfer: { isInternal: true, internalKind: "own_transfer" },
}

export function proposeReconciliation(
  stored: ReconciliationState,
  accountId: string,
  document: StatementDocument
): ReconciliationProposal {
  const state = withThirdPartyAsBankMovements(stored)
  const cutoffDay = todayKey(new Date(document.snapshotAt))
  const reconciledDay = state.reconciledUntil
    ? todayKey(new Date(state.reconciledUntil))
    : null
  const evidence = (i: number) => {
    const r = document.rows[i]
    return cap(
      `${document.source} · fila ${i + 1}: ${r.date} ${r.description} ${r.amount} ${r.currency}`
    )
  }

  const skipped: ReconciliationSkipped[] = []
  const has = (kind: string, currency: string) =>
    state.buckets.some((b) => b.kind === kind && b.currency === currency)
  const rowBucket = (currency: string) =>
    state.accountType === "credit_card"
      ? currency === "USD"
        ? "credit_international"
        : "credit_national"
      : "cash"
  const BUCKET_NAME: Record<string, string> = {
    cash: "caja",
    overdraft: "línea de crédito",
    credit_national: "cupo nacional",
    credit_international: "cupo internacional",
  }
  const buckets = document.buckets.filter((b) => {
    if (has(b.kind, b.currency)) return true
    skipped.push({
      reason: "bucket_not_in_account",
      detail: `La cartola trae ${BUCKET_NAME[b.kind]} en ${b.currency}, pero la cuenta no lo tiene; ese saldo no se concilia.`,
    })
    return false
  })

  const rows = document.rows
    .map((r, rowIndex) => ({ ...r, rowIndex }))
    .filter((r) => !reconciledDay || r.date >= reconciledDay)
  const skippedBeforeCutoff = document.rows.length - rows.length
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]
    if (has(rowBucket(r.currency), r.currency)) continue
    skipped.unshift({
      rowIndex: r.rowIndex,
      reason: "currency_without_bucket",
      detail: `Fila ${r.rowIndex + 1} (${r.date} ${r.description} ${r.amount} ${r.currency}): la cuenta no tiene cupo en ${r.currency}; no se concilia aquí.`,
    })
    rows.splice(i, 1)
  }

  const beforeCut = (m: ReconciliationMovement) => !!reconciledDay && m.date < reconciledDay
  const confirmed = state.movements.filter((m) => m.status === "confirmed")
  const used = new Set<string>()
  const heldSameDay = new Set<string>()
  const pairOf = new Map<string, number>()
  const matched: ReconciliationProposal["matched"] = []
  const corrections: BankReconciliationInput["corrections"] = []
  const ambiguous: Ambiguous[] = []
  const pending: typeof rows = []
  const pair = (rowIndex: number, m: ReconciliationMovement) => {
    used.add(m.id)
    pairOf.set(m.id, rowIndex)
    matched.push({ rowIndex, transactionId: m.id })
  }

  const sameSide = (r: (typeof rows)[number], m: ReconciliationMovement) =>
    r.kind === "overdraft_payment" && m.internalKind === "overdraft_payment"
      ? true
      : m.direction === r.direction

  const compatible = (r: (typeof rows)[number], m: ReconciliationMovement) =>
    !beforeCut(m) && sameSide(r, m) && daysApart(m.date, r.date) <= PAIR_DAYS &&
    (m.isInternal ? m.internalKind === r.kind :
      !ADDITION_KIND[r.kind]?.isInternal && r.kind !== "card_payment" &&
      (r.kind !== "reversal" || m.creditKind === "reversal") &&
      equivalentBankText(r.description, m.description))
  const undecided = new Set(rows.filter(needsTransferReview))
  const exact = rows.filter(r => !undecided.has(r)).flatMap((r) =>
    confirmed.filter((m) => m.currency === r.currency && m.amount === r.amount && compatible(r, m))
      .map((m) => ({ r, m, distance: daysApart(m.date, r.date) }))
  )
  const pairedRows = new Set<number>()
  const disputed = new Set<number>()
  const disputedReversals = new Map<number, ReconciliationMovement[]>()
  for (let distance = 0; distance <= PAIR_DAYS; distance++) {
    const group = exact.filter(({ r, m, distance: d }) =>
      d === distance && !pairedRows.has(r.rowIndex) && !used.has(m.id) && !disputed.has(r.rowIndex))
    const byRow = Map.groupBy(group, ({ r }) => r)
    const byMovement = Map.groupBy(group, ({ m }) => m)
    for (const { r, m } of group) {
      if (byRow.get(r)?.length !== 1 || byMovement.get(m)?.length !== 1) {
        if (r.kind === "reversal") {
          const credits = disputedReversals.get(r.rowIndex) ?? []
          credits.push(m)
          disputedReversals.set(r.rowIndex, credits)
        }
        disputed.add(r.rowIndex)
        used.add(m.id)
        continue
      }
      pairedRows.add(r.rowIndex)
      pair(r.rowIndex, m)
      if (m.origin === "receipt" || (m.date > cutoffDay && r.date <= cutoffDay))
        corrections.push({
          transactionId: m.id,
          date: r.date,
          description: m.description,
          amount: m.amount,
          currency: r.currency,
          categoryId: m.categoryId,
          evidence: evidence(r.rowIndex),
        })
    }
  }

  const candidate = (m: ReconciliationMovement) => ({
    id: m.id,
    date: m.date,
    description: m.description,
    amount: m.amount,
    currency: m.currency,
    categoryId: m.categoryId,
    origin: m.origin,
    ...(m.recurringOnly ? { recurringOnly: true } : {}),
  })

  const correctable = (
    m: ReconciliationMovement,
    r: { amount: number; currency: string }
  ) =>
    (m.amount === r.amount && m.currency === r.currency) ||
    canReconcileCorrection(m)

  for (const r of rows) {
    if (pairedRows.has(r.rowIndex) || undecided.has(r)) continue
    if (r.kind === "installment" || r.kind === "reversal") {
      pending.push(r)
      continue
    }
    const nearby = confirmed.filter((m) => !pairOf.has(m.id) && compatible(r, m))
    const installments = nearby.filter((m) => m.installmentItemId && !correctable(m, r))
    if (installments.length) {
      for (const m of installments) {
        used.add(m.id)
        if (m.date === cutoffDay) heldSameDay.add(m.id)
      }
      ambiguous.push({ rowIndex: r.rowIndex, reason: "installment", candidates: [], addition: null })
      continue
    }
    const found = nearby.filter((m) => correctable(m, r))
    if (!found.length) {
      pending.push(r)
      continue
    }
    const [m] = found
    if (found.length === 1 && !used.has(m.id) &&
      !rows.some((other) => other !== r && !undecided.has(other) && !pairedRows.has(other.rowIndex) &&
        other.kind !== "installment" && compatible(other, m))) {
      pair(r.rowIndex, m)
      corrections.push({
        transactionId: m.id,
        date: r.date,
        description: m.description,
        amount: r.amount,
        currency: r.currency,
        categoryId: m.categoryId,
        evidence: evidence(r.rowIndex),
        ...(m.linked && (m.amount !== r.amount || m.currency !== r.currency)
          ? { settleRecurringCharge: true }
          : {}),
      })
      continue
    }
    for (const c of found) used.add(c.id)
    ambiguous.push({
      rowIndex: r.rowIndex,
      reason: "multiple_candidates",
      candidates: found.map(candidate),
      addition: null,
    })
    pending.push(r)
  }

  const incomeIds = state.categories
    .filter((k) => k.type === "income")
    .map((k) => k.id)
  const learnedIncomeCategory = (description: string) => {
    const text = normalizeMovementText(description)
    return state.learnedIncomeCategories?.find(
      (l) => l.normalizedText === text && incomeIds.includes(l.categoryId)
    )?.categoryId
  }
  const incomeCategory = (description: string) => {
    const learned = learnedIncomeCategory(description)
    const top = state.topIncomeCategoryId
    return (
      learned ??
      (top && incomeIds.includes(top) ? top : null) ??
      incomeIds[0] ??
      null
    )
  }

  const words = (s: string) =>
    new Set(s.split(/\s+/).map(normalizeMerchant).filter((w) => w.length >= 4))
  const similarName = (a: string, b: string) => {
    const wb = words(b)
    return [...words(a)].some((w) => wb.has(w))
  }
  const incomeSourceFor = (r: { date: string; amount: number; currency: string; description: string }) => {
    const learned = learnedIncomeCategory(r.description)
    const found = (state.incomeSources ?? []).filter((s) => {
      if (s.currency !== r.currency) return false
      const occurrence = nearestOccurrence(s, r.date, PAIR_DAYS)
      if (!occurrence) return false
      const expected = s.amounts.find((a) => a.month === occurrence.slice(0, 7))?.amount ?? s.amount
      return (
        Math.abs(r.amount - expected) <= expected * INCOME_AMOUNT_TOLERANCE ||
        (s.categoryId === learned && similarName(s.name, r.description))
      )
    })
    return found.length === 1 ? found[0] : null
  }

  function linkIncome(a: Addition): Addition {
    if (a.creditKind !== "income") return a
    const source = incomeSourceFor(a)
    return source ? {
      ...a,
      incomeSourceId: source.id,
      categoryId: learnedIncomeCategory(a.description) ?? source.categoryId,
    } : a
  }

  for (const r of undecided) {
    const base = {
      date: r.date, amount: r.amount, description: r.description, currency: r.currency,
      direction: "credit" as const, categoryId: null, evidence: evidence(r.rowIndex),
    }
    const similar = state.movements.filter(m => isReconciliationDuplicate(base, m))
    const existing = similar.filter(m =>
      m.status === "confirmed" && !pairOf.has(m.id) && !beforeCut(m) &&
      m.currency === r.currency && m.amount === r.amount &&
      (m.isInternal
        ? m.internalKind === "own_transfer" || m.internalKind === "card_payment"
        : m.creditKind !== "reversal")
    )
    for (const m of existing) used.add(m.id)
    const categoryId = incomeCategory(r.description)
    ambiguous.push({
      rowIndex: r.rowIndex,
      reason: "transfer_kind",
      candidates: existing.map(m => ({
        ...candidate(m), creditKind: m.creditKind, internalKind: m.internalKind,
      })),
      addition: null,
      transferOptions: {
        reimbursement: withDistinct({ ...base, isInternal: false, creditKind: "reimbursement" }, similar),
        ...(state.accountType === "checking" ? {
          ownTransfer: withDistinct({ ...base, isInternal: true, internalKind: "own_transfer" }, similar),
        } : {}),
        ...(categoryId ? { income: withDistinct(linkIncome({ ...base, categoryId, isInternal: false, creditKind: "income" }), similar) } : {}),
      },
    })
  }

  const additions: Addition[] = []
  const chargesByRow = new Map<number, ReconciliationMovement[]>()
  const reversalsPerCharge = new Map<string, number>()
  for (const r of pending) {
    if (r.kind !== "reversal") continue
    const charges = confirmed.filter((m) =>
      m.direction === "debit" && !m.isInternal && !m.reimbursementAmount && !m.linked &&
      (!used.has(m.id) || pairOf.has(m.id)) &&
      !corrections.some((c) => c.transactionId === m.id) &&
      m.currency === r.currency && m.amount === r.amount &&
      m.date <= r.date && daysApart(m.date, r.date) <= REVERSAL_DAYS &&
      equivalentBankText(m.description, r.description)
    )
    chargesByRow.set(r.rowIndex, charges)
    for (const m of charges) reversalsPerCharge.set(m.id, (reversalsPerCharge.get(m.id) ?? 0) + 1)
  }
  const reversalTargets = new Set<string>()
  for (const r of pending) {
    const doubt = ambiguous.find((a) => a.rowIndex === r.rowIndex)
    const kind = ADDITION_KIND[r.kind]
    if (!kind) {
      if (!doubt)
        ambiguous.push({
          rowIndex: r.rowIndex,
          reason: r.kind === "installment" ? "installment" : "card_payment",
          candidates: [],
          addition: null,
        })
      continue
    }
    const addition: Addition = {
      date: r.date,
      description: r.description,
      amount: r.amount,
      currency: r.currency,
      categoryId: kind.creditKind === "income" ? incomeCategory(r.description) : null,
      evidence: evidence(r.rowIndex),
      direction: r.direction,
      ...kind,
    }
    const similar = state.movements.filter((m) =>
      isReconciliationDuplicate(addition, m)
    )
    const explained = (m: ReconciliationMovement) =>
      pairOf.has(m.id) || m.status === "reversed" || m.status === "duplicated"
    const ready = withDistinct(linkIncome(addition), similar)
    if (doubt) {
      doubt.addition = ready
      continue
    }
    const unexplained = similar.filter((m) =>
      !explained(m) && (!beforeCut(m) || (m.amount === r.amount && m.currency === r.currency))
    )
    const twin = additions.some((a) =>
      isDuplicateAddition(addition, a)
    )
    if (r.kind === "reversal") {
      const charges = chargesByRow.get(r.rowIndex) ?? []
      const credits = disputedReversals.get(r.rowIndex)
      if (credits) {
        for (const charge of charges) used.add(charge.id)
        ambiguous.push({
          rowIndex: r.rowIndex,
          reason: "multiple_candidates",
          candidates: credits.map(m => ({ ...candidate(m), direction: "credit" as const })),
          addition: ready,
        })
        continue
      }
      if (charges.length === 1 && reversalsPerCharge.get(charges[0].id) === 1 &&
          !unexplained.length && !twin) {
        reversalTargets.add(charges[0].id)
        additions.push({ ...ready, reversalOfId: charges[0].id })
      } else {
        for (const charge of charges) used.add(charge.id)
        ambiguous.push({
          rowIndex: r.rowIndex,
          reason: charges.length || twin ? "multiple_candidates" : "reversal_without_charge",
          candidates: twin ? [] : charges.map(candidate),
          addition: twin ? null : ready,
        })
      }
      continue
    }
    if (unexplained.length || twin) {
      const offered = unexplained.filter((m) => !beforeCut(m) && correctable(m, addition))
      for (const m of offered) used.add(m.id)
      for (const m of unexplained)
        if (!offered.includes(m) && m.date === cutoffDay) heldSameDay.add(m.id)
      ambiguous.push({
        rowIndex: r.rowIndex,
        reason: "multiple_candidates",
        candidates: offered.map(candidate),
        addition: twin ? null : ready,
      })
      continue
    }
    additions.push(ready)
  }

  function withDistinct(a: Addition, similar: ReconciliationMovement[]): Addition {
    if (!similar.length) return a
    return {
      ...a,
      distinctFrom: similar.map((m) => ({
        transactionId: m.id,
        evidence: cap(
          pairOf.has(m.id)
            ? `${a.evidence}; ${m.id} es el par de la fila ${pairOf.get(m.id)! + 1}`
            : beforeCut(m)
              ? `${a.evidence}; ${m.id} pertenece a un período ya conciliado`
            : m.status === "reversed" || m.status === "duplicated"
              ? `${a.evidence}; ${m.id} está anulado o duplicado en la app`
              : !correctable(m, a)
                ? `${a.evidence}; ${m.id} no admite corregir importe o moneda (vínculo, reembolso o interno): es otro movimiento`
                : `${a.evidence}; la persona confirmó que es otro movimiento que ${m.id}`
        ),
      })),
    }
  }

  const firstDay = document.rows.map((r) => r.date).sort()[0]
  const retentionNotices = firstDay
    ? confirmed
        .filter(
          (m) =>
            !m.isInternal &&
            (m.origin === "email" ? m.direction === "debit" : m.origin === "legacy") &&
            !used.has(m.id) &&
            !reversalTargets.has(m.id) &&
            !m.reimbursementAmount &&
            !m.linked &&
            m.date >= firstDay &&
            m.date <= cutoffDay &&
            (!reconciledDay || m.date >= reconciledDay) &&
            !(m.bankReceivedAt && new Date(m.bankReceivedAt) > new Date(document.snapshotAt))
        )
        .map((m) => ({
          before: {
            id: m.id, date: m.date, description: m.description, amount: m.amount,
            currency: m.currency, direction: m.direction as "debit" | "credit", categoryId: m.categoryId,
          },
          evidence: cap(
            `${document.source}: sin fila entre ${firstDay} y ${cutoffDay} para ${m.date} ${m.description} ${m.amount} ${m.currency}`
          ),
        }))
    : []

  const dateOf = (m: ReconciliationMovement) =>
    corrections.find((c) => c.transactionId === m.id)?.date ?? m.date
  const includedSameDayIds = matched
    .map((p) => p.transactionId)
    .filter((id) => {
      const m = state.movements.find((m) => m.id === id)
      return !!m && !reversalTargets.has(id) && dateOf(m) === cutoffDay
    })
    .concat([...heldSameDay].filter((id) => !reversalTargets.has(id)))
  const excludedSameDayIds = confirmed
    .filter(
      (m) =>
        m.date === cutoffDay &&
        !pairOf.has(m.id) &&
        !heldSameDay.has(m.id) &&
        !reversalTargets.has(m.id)
    )
    .map((m) => m.id)

  return {
    reconcileInput: {
      accountId,
      snapshotAt: document.snapshotAt,
      source: document.source,
      buckets,
      includedSameDayIds,
      ...(excludedSameDayIds.length ? { excludedSameDayIds } : {}),
      corrections,
      retentions: [],
      additions,
    },
    rows,
    ...(retentionNotices.length ? { retentionNotices } : {}),
    matched: matched.sort((a, b) => a.rowIndex - b.rowIndex),
    ambiguous: ambiguous.sort((a, b) => a.rowIndex - b.rowIndex),
    skippedBeforeCutoff,
    skipped,
  }
}

export async function proponerConciliacion(
  deps: { bankReconciliation: BankReconciliationStore },
  userId: string,
  accountId: string,
  document: StatementDocument
): Promise<ReconciliationProposal> {
  const loaded = await deps.bankReconciliation.withUserLock(userId, (tx) =>
    tx.loadState(userId, accountId)
  )
  if (!loaded) throw new NotOwnerError()
  return proposeReconciliation(loaded.state, accountId, document)
}
