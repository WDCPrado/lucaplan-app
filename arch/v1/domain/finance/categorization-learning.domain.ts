import type { Direction } from "./finance.domain.ts"

export type CategorizationCorrection = {
  id: string
  userId: string
  direction: Direction
  normalizedText: string
  sampleText: string
  categoryId: string
  note: string | null
}

export type CorrectionInput = {
  userId: string
  direction: Direction
  normalizedText: string
  sampleText: string
  categoryId: string
  note?: string | null
}

export interface CorrectionRepository {
  upsertByText(input: CorrectionInput): Promise<CategorizationCorrection>
  findByText(
    userId: string,
    direction: Direction,
    normalizedText: string
  ): Promise<CategorizationCorrection | null>
  listByUserDirection(
    userId: string,
    direction: Direction
  ): Promise<CategorizationCorrection[]>
  setNote(
    userId: string,
    direction: Direction,
    normalizedText: string,
    note: string
  ): Promise<void>
  countSameText(
    userId: string,
    direction: Direction,
    normalizedText: string,
    excludeId: string,
    categoryId: string
  ): Promise<number>
  applyCategoryToSameText(
    userId: string,
    direction: Direction,
    normalizedText: string,
    categoryId: string,
    excludeId: string
  ): Promise<number>
}

export function normalizeMovementText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\b([A-Z]{2,})\d[A-Z0-9]*/g, "$1")
    .replace(/\b\d[A-Z0-9]*\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function correctionTokens(normalized: string): Set<string> {
  return new Set(normalized.split(/[^A-Z0-9]+/).filter((t) => t.length >= 3))
}

export function diceSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  for (const t of a) if (b.has(t)) inter++
  return (2 * inter) / (a.size + b.size)
}

export const SIMILARITY_THRESHOLD = 0.5
export const MAX_CORRECTIONS_PER_PROMPT = 30

export function selectCorrectionsForBatch(
  movementTexts: string[],
  corrections: CategorizationCorrection[],
  max = MAX_CORRECTIONS_PER_PROMPT
): CategorizationCorrection[] {
  const normalized = movementTexts.map(normalizeMovementText)
  const exactSet = new Set(normalized)
  const movTokens = normalized.map(correctionTokens)
  const exact: CategorizationCorrection[] = []
  const similar: { c: CategorizationCorrection; score: number }[] = []
  for (const c of corrections) {
    if (exactSet.has(c.normalizedText)) {
      exact.push(c)
      continue
    }
    const tokens = correctionTokens(c.normalizedText)
    let best = 0
    for (const mt of movTokens) {
      const s = diceSimilarity(tokens, mt)
      if (s > best) best = s
    }
    if (best >= SIMILARITY_THRESHOLD) similar.push({ c, score: best })
  }
  similar.sort((a, b) => b.score - a.score)
  return [...exact, ...similar.map((s) => s.c)].slice(0, max)
}
