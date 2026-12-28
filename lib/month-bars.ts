import { dailyAllowance } from "./day-spend.ts"
import { spendPace } from "./spend-pace.ts"

const OUTLIER = 4

function scaleTop(amounts: number[], floor: number) {
  const spent = amounts.filter((amount) => amount > 0).sort((a, b) => a - b)
  const highest = spent.at(-1) ?? 0
  const typical = spent[Math.floor((spent.length - 1) / 2)] ?? 0
  return Math.max(1, floor, Math.min(highest, typical * OUTLIER))
}

export function monthBars({
  daily,
  budget,
  available,
  lastIndex,
  daysLeft,
}: {
  daily: number[]
  budget: number
  available: number
  lastIndex: number
  daysLeft: number
}) {
  const { cumulative, diff } = spendPace(daily, Math.max(0, budget), lastIndex)
  const allowance = dailyAllowance(available, daysLeft)
  const pace = budget > 0 && daily.length > 0 ? Math.round(budget / daily.length) : 0
  const bars = daily.map((amount, i) =>
    i <= lastIndex ? { spent: true, amount } : { spent: false, amount: allowance }
  )
  const top = scaleTop(daily.slice(0, lastIndex + 1), Math.max(pace, allowance))
  return {
    bars,
    allowance,
    pace,
    diff,
    top,
    remainingAfter: (index: number) => budget - cumulative[index + 1],
  }
}
