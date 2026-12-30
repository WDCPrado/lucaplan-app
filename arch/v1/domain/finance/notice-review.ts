import type { CurrencyCode } from "./money.ts"

export type NoticeAccount = {
  id: string
  bank: string
  last4: string
  currency: CurrencyCode
  type: "checking" | "credit_card"
}

export type NoticeSuggestion = {
  accountId: string | null
  date: string
  amount: number
  currency: CurrencyCode
  kind: "credit" | "order" | "expense" | "internal_payment"
}

export type NoticeReviewDetails = {
  accounts: NoticeAccount[]
  issues: string[]
  previousIssues?: string[]
  readingSource?: "saved" | "rules" | "luna"
  suggestion: NoticeSuggestion | null
  correctedAccountId: string | null
}
