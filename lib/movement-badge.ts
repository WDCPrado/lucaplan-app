import { limitShares } from "./plan-bars.ts"

export type UsageArc = { used: number; committed: number; label: string }

export function usageArc(
  category: { type: string; limit: number; used: number; committed: number },
  closed = false
): UsageArc | null {
  if (category.type !== "expense" || category.limit <= 0) return null
  const reserved = closed ? 0 : category.committed
  const { spent, committed } = limitShares(category.used, reserved, category.limit)
  const percent = (n: number) => Math.round(Math.max(0, (n / category.limit) * 100))
  return {
    used: spent,
    committed,
    label: `${percent(category.used)}% del tope usado${reserved > 0 ? ` y ${percent(reserved)}% comprometido` : ""}`,
  }
}

export function bankLetter(name: string): string {
  const own = name.trim().replace(/^banco(?:\s+de(?:l)?)?\s+/i, "")
  return (own || name.trim()).charAt(0).toUpperCase()
}
