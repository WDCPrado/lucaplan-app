import type {
  ReaderResult,
  ReadingMode,
} from "../../domain/finance/mailbox-reading.ts"
export type { ReaderResult } from "../../domain/finance/mailbox-reading.ts"

export async function readWithModes(
  mode: ReadingMode,
  rules: () => ReaderResult,
  luna: () => Promise<ReaderResult>
): Promise<ReaderResult> {
  throw new Error("Lectores todavía sin combinar")
}
