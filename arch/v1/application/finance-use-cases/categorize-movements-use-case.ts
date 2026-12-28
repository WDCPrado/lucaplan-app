import {
  categoryTypeForDirection,
  type CategoryRepository,
  type Direction,
  type Transaction,
  type TransactionRepository,
} from "../../domain/finance/finance.domain.ts"
import type { CategorizationProvider } from "../../domain/finance/categorization.port.ts"
import {
  selectCorrectionsForBatch,
  type CategorizationCorrection,
  type CorrectionRepository,
} from "../../domain/finance/categorization-learning.domain.ts"

const CHUNK = 100
const CONCURRENCY = 5
const SIDES: Direction[] = ["debit", "credit"]

export type CategorizeDeps = {
  transactions: TransactionRepository
  categories: CategoryRepository
  categorization: CategorizationProvider
  corrections?: CorrectionRepository
}

async function categorizeChunk(
  deps: CategorizeDeps,
  chunk: Transaction[],
  candidates: {
    id: string
    name: string
    type: "income" | "expense"
    description: string | null
  }[],
  allowed: Set<string>,
  corrections: CategorizationCorrection[]
): Promise<number> {
  let result: Record<string, string | null> = {}
  try {
    const relevant = selectCorrectionsForBatch(
      chunk.map((m) => m.description),
      corrections
    )
    result = await deps.categorization.categorize({
      movements: chunk.map((m) => ({
        id: m.id,
        description: m.description,
        amount: m.amount.toMajor(),
        direction: m.direction,
      })),
      categories: candidates,
      corrections: relevant.map((c) => ({
        text: c.sampleText,
        note: c.note,
        categoryId: c.categoryId,
      })),
    })
  } catch {
    return 0
  }
  let n = 0
  for (const m of chunk) {
    const chosen = result[m.id]
    if (chosen && allowed.has(chosen)) {
      if (await deps.transactions.setCategoryIfUncategorized(m.id, chosen)) n++
    }
  }
  return n
}

export async function categorizeMovements(
  deps: CategorizeDeps,
  userId: string,
  movements: Transaction[]
): Promise<number> {
  const pending = movements.filter(
    (m) =>
      m.categoryId === null &&
      m.status !== "reversed" &&
      m.status !== "duplicated"
  )
  if (pending.length === 0) return 0

  const cats = await deps.categories.listByUser(userId)
  let assigned = 0

  for (const dir of SIDES) {
    const catsForSide = cats.filter(
      (c) => c.type === categoryTypeForDirection(dir)
    )
    const group = pending.filter((m) => m.direction === dir)
    if (catsForSide.length === 0 || group.length === 0) continue
    const candidates = catsForSide.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      description: c.description,
    }))
    const allowed = new Set(catsForSide.map((c) => c.id))

    let corrections: CategorizationCorrection[] = []
    if (deps.corrections) {
      try {
        corrections = (
          await deps.corrections.listByUserDirection(userId, dir)
        ).filter((c) => allowed.has(c.categoryId))
      } catch {
        corrections = []
      }
    }

    const chunks: Transaction[][] = []
    for (let i = 0; i < group.length; i += CHUNK)
      chunks.push(group.slice(i, i + CHUNK))

    for (let i = 0; i < chunks.length; i += CONCURRENCY) {
      const wave = chunks.slice(i, i + CONCURRENCY)
      const counts = await Promise.all(
        wave.map((chunk) =>
          categorizeChunk(deps, chunk, candidates, allowed, corrections)
        )
      )
      assigned += counts.reduce((s, n) => s + n, 0)
    }
  }
  return assigned
}
