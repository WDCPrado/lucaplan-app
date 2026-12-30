import {
  AccountNotFoundError,
  NotOwnerError,
  CategoryNotFoundError,
  type CategoryRepository,
  type TransactionRepository,
  type Transaction,
} from "../../domain/finance/finance.domain.ts"
import { assertNotThirdParty } from "../../domain/finance/third-party-fund.domain.ts"
import {
  normalizeMovementText,
  type CorrectionRepository,
} from "../../domain/finance/categorization-learning.domain.ts"
import {
  RecurringCategoryRequiredError,
  type RecurringTemplateRepository,
} from "../../domain/finance/recurring.domain.ts"
import {
  InstallmentCategoryRequiredError,
  type InstallmentPlanRepository,
} from "../../domain/finance/installment.domain.ts"

export async function categorizeTransaction(
  deps: {
    transactions: TransactionRepository
    categories: CategoryRepository
    corrections?: CorrectionRepository
    recurring?: RecurringTemplateRepository
    installments?: InstallmentPlanRepository
  },
  userId: string,
  transactionId: string,
  categoryId: string | null
): Promise<{
  transaction: Transaction
  sameTextCount: number
  previousCategoryId: string | null
  learnedCategoryId: string | null
}> {
  const tx = await deps.transactions.findById(transactionId)
  if (!tx) throw new AccountNotFoundError(transactionId)
  if (tx.userId !== userId) throw new NotOwnerError()
  assertNotThirdParty(tx)
  if (!categoryId && tx.recurringTemplateId)
    throw new RecurringCategoryRequiredError()
  const plan = deps.installments
    ? await deps.installments.findByTransaction(transactionId)
    : null
  if (!categoryId && plan) throw new InstallmentCategoryRequiredError()
  if (categoryId) {
    const cat = await deps.categories.findById(categoryId)
    if (!cat) throw new CategoryNotFoundError(categoryId)
    if (cat.userId !== userId) throw new NotOwnerError()
  }
  const transaction = await deps.transactions.setCategory(
    transactionId,
    categoryId
  )

  if (categoryId && tx.recurringTemplateId && deps.recurring)
    await deps.recurring.setCategory(tx.recurringTemplateId, categoryId)

  if (categoryId && plan && deps.installments)
    await deps.installments.setCategory(plan.id, categoryId)

  let sameTextCount = 0
  let learnedCategoryId: string | null = null
  if (categoryId && deps.corrections) {
    try {
      const normalizedText = normalizeMovementText(tx.description)
      if (normalizedText) {
        const learned = await deps.corrections.findByText(
          userId,
          tx.direction,
          normalizedText
        )
        if (!learned || learned.categoryId === categoryId) {
          await deps.corrections.upsertByText({
            userId,
            direction: tx.direction,
            normalizedText,
            sampleText: tx.description,
            categoryId,
          })
        } else {
          learnedCategoryId = learned.categoryId
        }
        sameTextCount = await deps.corrections.countSameText(
          userId,
          tx.direction,
          normalizedText,
          tx.id,
          categoryId
        )
      }
    } catch {
      // best-effort: la categoría ya quedó asignada; el aprendizaje no bloquea la operación
    }
  }
  return {
    transaction,
    sameTextCount,
    previousCategoryId: tx.categoryId,
    learnedCategoryId,
  }
}
