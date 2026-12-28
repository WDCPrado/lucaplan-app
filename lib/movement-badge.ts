export type UsageArc = { used: number; committed: number; label: string }

export function usageArc(category: { type: string; limit: number; used: number; committed: number }): UsageArc | null {
  if (category.type !== "expense" || category.limit <= 0) return null
  const percent = (n: number) => Math.max(0, (n / category.limit) * 100)
  const used = Math.min(100, percent(category.used))
  return {
    used,
    committed: Math.min(100 - used, percent(category.committed)),
    label: `${Math.round(percent(category.used))}% del tope usado`,
  }
}

export function bankLetter(name: string): string {
  const own = name.trim().replace(/^banco(?:\s+de(?:l)?)?\s+/i, "")
  return (own || name.trim()).charAt(0).toUpperCase()
}
