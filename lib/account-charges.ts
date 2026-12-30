import type { TransactionDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

type ChargeTx = Pick<
  TransactionDTO,
  | "accountId"
  | "amount"
  | "amountClp"
  | "currency"
  | "direction"
  | "status"
  | "isInternal"
  | "categoryId"
  | "categoryName"
  | "categoryIcon"
  | "categoryColor"
>

export type ChargeGroup = {
  id: string
  name: string
  icon: string | null
  color: string | null
  amount: number
}

export const NO_CATEGORY = "sin-categoria"

export const chargeGroupOf = (tx: Pick<ChargeTx, "categoryId">) =>
  tx.categoryId ?? NO_CATEGORY

export const isCharge = (tx: ChargeTx) =>
  tx.status === "confirmed" && tx.direction === "debit" && !tx.isInternal

export function accountCharges(transactions: ChargeTx[], accountId: string) {
  const groups = new Map<string, ChargeGroup>()
  let total = 0
  let unconverted = 0
  for (const tx of transactions) {
    if (tx.accountId !== accountId || !isCharge(tx)) continue
    const clp = tx.currency === "CLP" ? tx.amount : tx.amountClp
    if (clp == null) {
      unconverted++
      continue
    }
    const amount = Math.abs(clp)
    const id = chargeGroupOf(tx)
    const group = groups.get(id) ?? {
      id,
      name: tx.categoryName ?? "Sin categoría",
      icon: tx.categoryIcon,
      color: tx.categoryColor,
      amount: 0,
    }
    group.amount += amount
    groups.set(id, group)
    total += amount
  }
  return {
    total,
    unconverted,
    groups: [...groups.values()].sort((a, b) => b.amount - a.amount),
  }
}
