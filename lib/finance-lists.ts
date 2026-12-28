import type {
  CategoryDTO,
  TransactionDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

export const VISIBLE_ROWS = 5

export function netTotal(
  txs: Pick<TransactionDTO, "amount" | "amountClp" | "currency" | "direction" | "isInternal">[]
): number | null {
  let total = 0
  for (const tx of txs) {
    if (tx.isInternal) continue
    const clp = tx.currency === "CLP" ? tx.amount : tx.amountClp
    if (clp == null) return null
    total += tx.direction === "credit" ? Math.abs(clp) : -Math.abs(clp)
  }
  return total
}

export function overLimitFirst<T extends Pick<CategoryDTO, "available">>(categories: T[]): T[] {
  return [...categories].sort(
    (a, b) => Math.min(a.available, 0) - Math.min(b.available, 0)
  )
}
