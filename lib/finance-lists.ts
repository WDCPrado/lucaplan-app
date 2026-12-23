import type {
  CategoryDTO,
  TransactionDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

/** Filas a la vista antes de «Ver más». */
export const VISIBLE_ROWS = 5

/**
 * Suma con signo en pesos, sin los ajustes internos. null si un movimiento en otra moneda no trae su
 * equivalente: no se muestra una suma a la que le falta algo.
 */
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

/**
 * Categorías que pasaron su tope primero, la más pasada arriba; el resto conserva su orden.
 * `visible` es cuántas mostrar plegada: nunca esconde una que se pasó.
 */
export function overLimitFirst<T extends Pick<CategoryDTO, "available">>(categories: T[]) {
  return {
    sorted: [...categories].sort(
      (a, b) => Math.min(a.available, 0) - Math.min(b.available, 0)
    ),
    visible: Math.max(VISIBLE_ROWS, categories.filter((c) => c.available < 0).length),
  }
}
