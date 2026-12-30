import {
  compareReadings,
  type ReadingMode,
  type ReaderResult,
} from "../../domain/finance/mailbox-reading.ts"
export type { ReaderResult } from "../../domain/finance/mailbox-reading.ts"

export async function readWithModes(
  mode: ReadingMode,
  rules: () => ReaderResult,
  luna: () => Promise<ReaderResult>,
  purpose: "ingest" | "retry" = "ingest"
): Promise<ReaderResult> {
  const first = mode === "luna" ? null : rules()
  if (mode === "rules" && first) return first
  let second: ReaderResult
  try {
    second = await luna()
  } catch {
    second = { kind: "review", reason: "unavailable" }
  }
  if (!first) return second
  if (
    purpose === "retry" &&
    first.kind !== "review" &&
    (second.kind === "review" || second.kind === "skip")
  )
    return second
  return compareReadings(first, second)
}
