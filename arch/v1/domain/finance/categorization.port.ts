
import type { CategoryType, Direction } from "./finance.domain.ts"

export type CategorizationMovement = {
  id: string
  description: string
  amount: number
  direction: Direction
}

export type CategorizationCategory = {
  id: string
  name: string
  type: CategoryType
  description: string | null
}

export type CategorizationCorrectionHint = {
  text: string
  note: string | null
  categoryId: string
}

export interface CategorizationProvider {
  categorize(input: {
    movements: CategorizationMovement[]
    categories: CategorizationCategory[]
    corrections?: CategorizationCorrectionHint[]
  }): Promise<Record<string, string | null>>
}
