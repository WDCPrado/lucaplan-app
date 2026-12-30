import { isDuplicateInstallmentPayment } from "./duplicate-installment-payment.ts"
import type { BudgetPeriodDeps } from "./budget-period-use-cases.ts"
import {
  type Account,
  type AccountRepository,
  type CategoryRepository,
  type TransactionRepository,
  type Transaction,
  type Direction,
  AccountNotFoundError,
  CategoryNotFoundError,
  NotOwnerError,
  ConnectedAccountReadOnlyError,
} from "../../domain/finance/finance.domain.ts"
import { Money } from "../../domain/finance/money.ts"
import { assertNotThirdParty } from "../../domain/finance/third-party-fund.domain.ts"
import { RecurringCategoryRequiredError } from "../../domain/finance/recurring.domain.ts"
import {
  InstallmentAmountReadOnlyError,
  InstallmentCategoryRequiredError,
  type InstallmentPlanRepository,
} from "../../domain/finance/installment.domain.ts"

export type UpdateTransactionInput = {
  transactionId: string
  description: string
  amount: number
  direction: Direction
  categoryId: string | null
  date?: Date
}

type Deps = BudgetPeriodDeps & {
  accounts: AccountRepository
  transactions: TransactionRepository
  installments?: InstallmentPlanRepository
}

async function loadOwned(deps: Deps, userId: string, transactionId: string) {
  const tx = await deps.transactions.findById(transactionId)
  if (!tx) throw new AccountNotFoundError(transactionId)
  if (tx.userId !== userId) throw new NotOwnerError()
  const account = await deps.accounts.findById(tx.accountId)
  if (!account) throw new AccountNotFoundError(tx.accountId)
  return { tx, account }
}

async function loadEditable(deps: Deps, userId: string, transactionId: string) {
  const loaded = await loadOwned(deps, userId, transactionId)
  assertNotThirdParty(loaded.tx)
  if (editRejection(loaded.account)) throw new ConnectedAccountReadOnlyError()
  return loaded
}

export function editRejection(
  account: Pick<Account, "provider">
): string | null {
  return account.provider !== "manual"
    ? "Es de una cuenta conectada por correo: solo se puede cambiar su categoría"
    : null
}

export function deleteRejection(
  account: Pick<Account, "provider">,
  tx: Pick<Transaction, "direction" | "categoryId">,
  duplicateInstallment: boolean
): string | null {
  if (
    account.provider !== "manual" &&
    tx.direction !== "credit" &&
    tx.categoryId &&
    !duplicateInstallment
  )
    return "Es un cargo categorizado de una cuenta conectada: el banco es la fuente y no se borra"
  return null
}

export async function updateTransaction(
  deps: Deps & { categories: CategoryRepository },
  userId: string,
  input: UpdateTransactionInput
): Promise<Transaction> {
  const { tx } = await loadEditable(deps, userId, input.transactionId)
  if (!input.categoryId && tx.recurringTemplateId)
    throw new RecurringCategoryRequiredError()
  if (input.categoryId && input.categoryId !== tx.categoryId) {
    const category = await deps.categories.findById(input.categoryId)
    if (!category) throw new CategoryNotFoundError(input.categoryId)
    if (category.userId !== userId) throw new NotOwnerError()
  }
  const amount = Money.of(input.amount, tx.amount.currency)
  const amountChanged = amount.compare(tx.amount) !== 0
  if (tx.installmentItemId) {
    if (!input.categoryId) throw new InstallmentCategoryRequiredError()
    if (amountChanged) throw new InstallmentAmountReadOnlyError()
  }
  const dayOf = (d: Date) => d.toISOString().slice(0, 10)
  const date = input.date ?? tx.date
  const updated = await deps.transactions.update({
    id: input.transactionId,
    description: input.description,
    date,
    amount,
    direction: input.direction,
    categoryId: input.categoryId,
    clearReconciliation: amountChanged || dayOf(date) !== dayOf(tx.date),
  })
  if (
    tx.installmentItemId &&
    input.categoryId &&
    input.categoryId !== tx.categoryId &&
    deps.installments
  ) {
    const plan = await deps.installments.findByTransaction(tx.id)
    if (plan) await deps.installments.setCategory(plan.id, input.categoryId)
  }
  return updated
}

export async function deleteTransaction(
  deps: Deps,
  userId: string,
  transactionId: string
): Promise<void> {
  const { tx, account } = await loadOwned(deps, userId, transactionId)
  assertNotThirdParty(tx)
  const duplicate =
    account.provider !== "manual" &&
    tx.direction !== "credit" &&
    !!tx.categoryId &&
    (await isDuplicateInstallmentPayment(deps, userId, tx))
  if (deleteRejection(account, tx, duplicate))
    throw new ConnectedAccountReadOnlyError()
  await deps.transactions.delete(transactionId)
}
