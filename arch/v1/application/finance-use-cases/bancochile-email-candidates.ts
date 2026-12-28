import type { CurrencyCode } from "../../domain/finance/money.ts"
import type { EmailSkipReason, ParsedEmail } from "./bank-email-map.ts"

export type CheckingCandidate = {
  kind: "checking"
  ref: string
  last4: string
  movementCount: number
}

export type CardCandidate = {
  kind: "credit_card"
  last4: string
  currencies: CurrencyCode[]
  movementCount: number
}

export type InstrumentCandidate = CheckingCandidate | CardCandidate

export type EmailScanSummary = {
  candidates: InstrumentCandidate[]
  totalMessages: number
  expenseCount: number
  internalCount: number
  primaryCheckingCount: number
  skippedCount: number
  skippedReasons: Partial<Record<EmailSkipReason, number>>
}

export function detectCandidates(parsed: ParsedEmail[]): EmailScanSummary {
  const checkingCounts = new Map<string, number>()
  const cardCounts = new Map<
    string,
    { currencies: Set<CurrencyCode>; count: number }
  >()
  let expenseCount = 0
  let internalCount = 0
  let primaryCheckingCount = 0
  let skippedCount = 0
  const skippedReasons: Partial<Record<EmailSkipReason, number>> = {}

  for (const p of parsed) {
    if (!p.ok) {
      skippedCount++
      skippedReasons[p.reason] = (skippedReasons[p.reason] ?? 0) + 1
      continue
    }
    const e = p.event
    if (e.kind === "expense") expenseCount++
    else internalCount++
    if (!e.instrument) continue
    if (e.instrument.kind === "primary_checking") {
      primaryCheckingCount++
      continue
    }
    if (e.instrument.kind === "checking") {
      checkingCounts.set(
        e.instrument.ref,
        (checkingCounts.get(e.instrument.ref) ?? 0) + 1
      )
    } else {
      const entry = cardCounts.get(e.instrument.last4) ?? {
        currencies: new Set<CurrencyCode>(),
        count: 0,
      }
      entry.currencies.add(e.amount.currency)
      entry.count++
      cardCounts.set(e.instrument.last4, entry)
    }
  }

  const fullRefs = [...checkingCounts.keys()].filter((r) => r.length > 4)
  const checking = new Map<string, number>()
  for (const [ref, count] of checkingCounts) {
    if (ref.length === 4) {
      const matches = fullRefs.filter((f) => f.endsWith(ref))
      const target = matches.length === 1 ? matches[0] : ref
      checking.set(target, (checking.get(target) ?? 0) + count)
    } else {
      checking.set(ref, (checking.get(ref) ?? 0) + count)
    }
  }

  const candidates: InstrumentCandidate[] = [
    ...[...checking.entries()].map(
      ([ref, movementCount]): CheckingCandidate => ({
        kind: "checking",
        ref,
        last4: ref.slice(-4),
        movementCount,
      })
    ),
    ...[...cardCounts.entries()].map(
      ([last4, { currencies, count }]): CardCandidate => ({
        kind: "credit_card",
        last4,
        currencies: [...currencies].sort(),
        movementCount: count,
      })
    ),
  ]

  return {
    candidates,
    totalMessages: parsed.length,
    expenseCount,
    internalCount,
    primaryCheckingCount,
    skippedCount,
    skippedReasons,
  }
}
