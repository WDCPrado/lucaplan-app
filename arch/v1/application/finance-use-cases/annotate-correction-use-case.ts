import {
  AccountNotFoundError,
  NotOwnerError,
  type TransactionRepository,
} from "../../domain/finance/finance.domain.ts"
import {
  normalizeMovementText,
  type CorrectionRepository,
} from "../../domain/finance/categorization-learning.domain.ts"

export async function annotateCorrection(
  deps: {
    transactions: TransactionRepository
    corrections: CorrectionRepository
  },
  userId: string,
  transactionId: string,
  input: { note?: string; applyToSameText?: boolean }
): Promise<{ applied: number }> {
  const tx = await deps.transactions.findById(transactionId)
  if (!tx) throw new AccountNotFoundError(transactionId)
  if (tx.userId !== userId) throw new NotOwnerError()
  if (!tx.categoryId) return { applied: 0 }
  const normalizedText = normalizeMovementText(tx.description)
  if (!normalizedText) return { applied: 0 }

  const learned = await deps.corrections.findByText(
    userId,
    tx.direction,
    normalizedText
  )
  const replacesLearned = !!learned && learned.categoryId !== tx.categoryId
  if (input.applyToSameText && replacesLearned)
    await deps.corrections.upsertByText({
      userId,
      direction: tx.direction,
      normalizedText,
      sampleText: tx.description,
      categoryId: tx.categoryId,
    })

  const note = input.note?.trim()
  if (note && (!replacesLearned || input.applyToSameText))
    await deps.corrections.setNote(userId, tx.direction, normalizedText, note)

  let applied = 0
  if (input.applyToSameText) {
    applied = await deps.corrections.applyCategoryToSameText(
      userId,
      tx.direction,
      normalizedText,
      tx.categoryId,
      tx.id
    )
  }
  return { applied }
}
