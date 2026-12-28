import type { CategoryType } from "../finance/finance.domain.ts"

const ICON_NAMES = [
  "ShoppingBag",
  "ShoppingCart",
  "Utensils",
  "UtensilsCrossed",
  "Coffee",
  "Car",
  "Bus",
  "Fuel",
  "Plane",
  "House",
  "Zap",
  "Wifi",
  "Smartphone",
  "Shirt",
  "Gift",
  "Heart",
  "HeartPulse",
  "Stethoscope",
  "GraduationCap",
  "BookOpen",
  "Dumbbell",
  "Film",
  "Popcorn",
  "Music",
  "Gamepad2",
  "PiggyBank",
  "CreditCard",
  "Wallet",
  "Receipt",
  "TrendingUp",
  "Baby",
  "PawPrint",
  "Wrench",
  "Droplet",
  "Flame",
] as const
export type CategoryIconName = (typeof ICON_NAMES)[number]
export const CATEGORY_ICON_NAMES: readonly string[] = ICON_NAMES

export const CATEGORY_COLOR_VALUES: readonly string[] = [
  "#6366f1",
  "#3b82f6",
  "#06b6d4",
  "#10b981",
  "#84cc16",
  "#eab308",
  "#f97316",
  "#ef4444",
  "#ec4899",
  "#a855f7",
  "#14b8a6",
  "#64748b",
]

export type BaseCategory = {
  name: string
  type: CategoryType
  icon: string
  color: string
  description: string | null
}

export interface CategoryProposer {
  propose(input: {
    description: string
    base: readonly BaseCategory[]
  }): Promise<unknown>
}

export interface CategoryUsage {
  usedCategoryIds(userId: string): Promise<Set<string>>
}

export interface OnboardingRepository {
  completedAt(userId: string): Promise<Date | null>
  markCompleted(userId: string, at: Date): Promise<void>
}

export class OnboardingCompletedError extends Error {
  constructor() {
    super("El onboarding ya terminó")
    this.name = "OnboardingCompletedError"
  }
}

export class ConcurrentCategorySaveError extends Error {
  constructor() {
    super("Otro guardado de tus categorías está en curso; vuelve a intentarlo")
    this.name = "ConcurrentCategorySaveError"
  }
}

export class AmbiguousCategoryNameError extends Error {
  constructor(name: string) {
    super(
      `Tienes más de una categoría llamada «${name}» con distintas mayúsculas; escríbela igual que una de ellas`
    )
    this.name = "AmbiguousCategoryNameError"
  }
}
