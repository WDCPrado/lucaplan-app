import type { BankMovementKey } from "./bank-reconciliation.domain.ts"
import { CURRENCY_DECIMALS } from "./money.ts"

// Cada nueva corrección envuelve la conciliación anterior en "original".
// Las altas de cartola sin aviso previo no tienen una compra original.
export function originalBankMovement(reconciliation: unknown): BankMovementKey | null {
  if (!reconciliation || typeof reconciliation !== "object" || !("original" in reconciliation))
    return null
  let movement = reconciliation.original
  while (movement && typeof movement === "object" && "original" in movement)
    movement = movement.original
  if (!movement || typeof movement !== "object") return null
  const { date, description, amount, currency, direction } = movement as Record<string, unknown>
  if (
    typeof date !== "string" || typeof description !== "string" ||
    typeof amount !== "number" || !Number.isFinite(amount) ||
    typeof currency !== "string" || !Object.hasOwn(CURRENCY_DECIMALS, currency) ||
    typeof direction !== "string"
  ) return null
  return { date, description, amount, currency, direction }
}
