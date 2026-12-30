import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import type { ReaderResult } from "../../domain/finance/mailbox-reading.ts"

export function readTransferNotice(message: BankEmailMessage): ReaderResult {
  return { kind: "skip" }
}
