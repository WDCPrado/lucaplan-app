export const CANDIDATES_DAYS_BEFORE = 120
export const CANDIDATES_DAYS_AFTER = 7
export const MAX_CANDIDATES = 50

export type CandidateRow = {
  id: string
  date: string // YYYY-MM-DD
  description: string
  amount: number
  linked: number
  categoryName?: string
}

const DAY = 86_400_000

export function rankReimbursementCandidates<T extends CandidateRow>(
  sourceDate: string,
  sourceFree: number,
  rows: T[],
  matches: (row: Omit<T, "linked"> & { free: number }) => boolean = (row) => row.free === sourceFree
): (Omit<T, "linked"> & { free: number })[] {
  if (sourceFree <= 0) return []
  const at = Date.parse(sourceDate)
  const distance = (date: string) => Math.abs(Date.parse(date) - at) / DAY
  return rows
    .map(({ linked, ...row }) => ({ ...row, free: Math.round((row.amount - linked) * 100) / 100 }))
    .filter((row) => row.free > 0)
    .map((row) => ({ row, match: Number(matches(row)) }))
    .sort(
      (a, b) =>
        b.match - a.match ||
        distance(a.row.date) - distance(b.row.date) ||
        a.row.id.localeCompare(b.row.id)
    )
    .map(({ row }) => row)
    .slice(0, MAX_CANDIDATES)
}
