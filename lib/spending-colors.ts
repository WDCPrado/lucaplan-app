export function spendingLevel(spent: number, limit: number) {
  const ratio =
    limit > 0 ? Math.max(0, spent) / limit : spent > 0 ? Infinity : 0
  if (ratio <= 1 / 3) return "low"
  if (ratio <= 2 / 3) return "mid"
  return "high"
}

const COLORS = {
  low: { bar: "bg-success", text: "text-success", stroke: "var(--success)" },
  mid: {
    bar: "bg-warning-bar",
    text: "text-warning",
    stroke: "var(--warning-bar)",
  },
  high: {
    bar: "bg-spent-high",
    text: "text-spent-high",
    stroke: "var(--spent-high)",
  },
}

export function spendingColors(spent: number, limit: number) {
  return COLORS[spendingLevel(spent, limit)]
}
