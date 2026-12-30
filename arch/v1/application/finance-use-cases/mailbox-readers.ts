import { isReviewCode } from "../../../../lib/mailbox-reading-schemas.ts"
import {
  compareReadings,
  type ReadingMode,
  type ReaderResult,
} from "../../domain/finance/mailbox-reading.ts"
export type { ReaderResult } from "../../domain/finance/mailbox-reading.ts"

export type Readings = { rules: ReaderResult | null; luna: ReaderResult | null }

export type ReaderOutcome = {
  mode: ReadingMode
  origin: "rules" | "luna" | "both" | "none"
  review: boolean
  cause: string
}

const recognized = (read: ReaderResult | null) =>
  read?.kind === "event" || read?.kind === "transfer"

function causes(read: ReaderResult | null) {
  if (read?.kind === "skip") return ["not_recognized"]
  if (read?.kind !== "review") return []
  return read.issues?.length ? read.issues : [read.reason]
}

export function readerOutcome(
  mode: ReadingMode,
  { rules, luna }: Readings,
  result: ReaderResult
): ReaderOutcome {
  const byRules = recognized(rules)
  const byLuna = recognized(luna)
  const review = result.kind === "review"
  const codes = review ? causes(result) : [...causes(rules), ...causes(luna)]
  const cause = [
    ...new Set(codes.map((c) => (isReviewCode(c) ? c : "other"))),
  ].sort()
  return {
    mode,
    origin:
      byRules && byLuna ? "both" : byRules ? "rules" : byLuna ? "luna" : "none",
    review,
    cause: cause.join("+") || "ok",
  }
}

export async function readWithModes(
  mode: ReadingMode,
  rules: () => ReaderResult,
  luna: () => Promise<ReaderResult>,
  purpose: "ingest" | "retry" = "ingest",
  observe?: (readings: Readings) => void
): Promise<ReaderResult> {
  const first = mode === "luna" ? null : rules()
  if (mode === "rules" && first) {
    observe?.({ rules: first, luna: null })
    return first
  }
  let second: ReaderResult
  try {
    second = await luna()
  } catch {
    second = { kind: "review", reason: "unavailable" }
  }
  observe?.({ rules: first, luna: second })
  if (!first) return second
  if (
    purpose === "retry" &&
    first.kind !== "review" &&
    (second.kind === "review" || second.kind === "skip")
  )
    return second
  return compareReadings(first, second)
}
