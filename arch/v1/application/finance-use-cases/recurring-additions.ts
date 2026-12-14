import {
  canReconcileCorrection,
  isPendingRecurring,
  type ReconciliationAddition,
  type ReconciliationCorrection,
  type ReconciliationState,
} from "../../domain/finance/bank-reconciliation.domain.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import {
  hasEnded,
  matchesTemplate,
  periodsAround,
  type MovementForMatch,
} from "../../domain/finance/recurring.domain.ts"

/** Solo vinculamos si la fila tiene un único período posible y ese período una única fila. */
export function linkRecurringCharges(
  state: ReconciliationState,
  accountId: string,
  additions: ReconciliationAddition[],
  corrections: ReconciliationCorrection[]
) {
  if (
    !state.recurringTemplates?.length ||
    (!additions.length && !corrections.length)
  )
    return { additions, corrections }
  const pending = new Set(
    state.movements.filter(isPendingRecurring).map((m) => m.id)
  )
  const templates = state.recurringTemplates
    .filter((t) => t.accountId === accountId)
    .map(({ transactions, ...t }) => ({
      ...t,
      baseAmount: Money.of(t.baseAmount, t.currency),
      startDate: new Date(t.startDate),
      endDate: t.endDate ? new Date(t.endDate) : null,
      // Si el período se pagó en otra cuenta, tampoco está libre en esta.
      occupied: new Set(
        transactions
          .filter((tx) => !pending.has(tx.id))
          .map((tx) => tx.periodKey)
      ),
    }))

  const counts = new Map<string, number>()
  function candidatesFor(
    a: ReconciliationAddition | ReconciliationCorrection["after"]
  ) {
    if (a.direction !== "debit" || a.isInternal) return []
    if (
      "transactionId" in a &&
      (a.origin !== "email" || a.linked || !canReconcileCorrection(a))
    )
      return []
    const date = new Date(a.date)
    const movement: MovementForMatch = {
      description: a.description,
      amount: Money.of(a.amount, a.currency as CurrencyCode),
      direction: a.direction,
    }
    return templates.flatMap((t) => {
      if (
        (a.categoryId && a.categoryId !== t.categoryId) ||
        hasEnded(t, date) ||
        !matchesTemplate(movement, t)
      )
        return []
      return periodsAround(t, date)
        .filter((p) => !t.occupied.has(p.periodKey))
        .map(({ periodKey }) => {
          // Las filas ambiguas también compiten, aunque ellas mismas no se vayan a vincular.
          const key = t.id + "|" + periodKey
          counts.set(key, (counts.get(key) ?? 0) + 1)
          return {
            key,
            recurringTemplateId: t.id,
            categoryId: t.categoryId,
            periodKey,
          }
        })
    })
  }

  // Contar las dos listas antes de asignar: el alta no tiene prioridad sobre el aviso corregido.
  const newCharges = additions.map(candidatesFor)
  const corrected = corrections.map((c) => candidatesFor(c.after))
  function uniqueLink(options: ReturnType<typeof candidatesFor>) {
    if (options.length !== 1 || counts.get(options[0].key) !== 1) return null
    const { recurringTemplateId, periodKey, categoryId } = options[0]
    return { recurringTemplateId, periodKey, categoryId }
  }
  return {
    additions: additions.map((a, i) => ({
      ...a,
      ...uniqueLink(newCharges[i]),
    })),
    corrections: corrections.map((c, i) => {
      const link = uniqueLink(corrected[i])
      return link
        ? {
            before: c.before,
            after: { ...c.after, ...link, linked: true, recurringOnly: true },
          }
        : c
    }),
  }
}
