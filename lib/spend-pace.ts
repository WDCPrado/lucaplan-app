export function spendPace(spend: number[], limit: number, lastIndex: number) {
  const n = spend.length
  const ideal = Array.from({ length: n + 1 }, (_, k) =>
    n ? (limit * k) / n : 0
  )
  const cumulative = [0]
  for (let i = 0; i <= Math.min(lastIndex, n - 1); i++)
    cumulative.push(cumulative[i] + spend[i])
  const k = cumulative.length - 1
  const diff = Math.round(cumulative[k] - ideal[k])
  return { ideal, cumulative, diff }
}
