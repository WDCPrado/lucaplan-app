import {
  AccountNotFoundError,
  InvalidCreditKindChangeError,
  NotOwnerError,
  type Transaction,
} from "../../domain/finance/finance.domain.ts"
import type { ChangeCreditKindInput } from "../../../../lib/schemas/credit-kind.ts"
import { followIncome, type FollowIncomeDeps, type FollowIncomeSeed } from "./follow-income.ts"

export async function changeCreditKind(
  deps: FollowIncomeDeps,
  userId: string,
  input: ChangeCreditKindInput,
  opts: { today?: string } = {}
): Promise<{ transaction: Transaction; seed: FollowIncomeSeed | null }> {
  const tx = await deps.transactions.findById(input.transactionId)
  if (!tx) throw new AccountNotFoundError(input.transactionId)
  if (tx.userId !== userId) throw new NotOwnerError()
  if (
    tx.direction !== "credit" ||
    tx.isInternal ||
    (tx.creditKind !== "income" && tx.creditKind !== "reimbursement")
  )
    throw new InvalidCreditKindChangeError()
  if (tx.creditKind === input.creditKind) return { transaction: tx, seed: null }
  const { result, seed } = await followIncome(
    deps,
    userId,
    () => deps.transactions.setCreditKind(tx.id, input.creditKind, userId),
    { allModes: true, today: opts.today }
  )
  return { transaction: result, seed }
}
