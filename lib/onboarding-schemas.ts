import { z } from "zod"
import { CATEGORY_TYPES } from "../arch/v1/domain/finance/finance.domain.ts"


export const DESCRIPTION_MAX = 1500

export const proposeCategoriesInput = z.object({
  description: z
    .string({ error: "Cuéntanos un poco de tu día a día" })
    .trim()
    .min(10, "Cuéntanos un poco más (al menos 10 caracteres)")
    .max(DESCRIPTION_MAX, `Máximo ${DESCRIPTION_MAX} caracteres`),
})

export const onboardingCategory = z.object({
  name: z.string().trim().min(1, "La categoría necesita un nombre").max(40),
  type: z.enum(CATEGORY_TYPES),
  icon: z.string().min(1),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  description: z.string().trim().max(400).nullable(),
})
export type OnboardingCategory = z.infer<typeof onboardingCategory>

export const proposeCategoriesOutput = z.object({
  source: z.enum(["ai", "default"]),
  categories: z.array(
    onboardingCategory.extend({
      change: z.enum(["kept", "edited", "added"]),
      reason: z.string().max(160).nullable(),
    })
  ),
})
export type ProposeCategoriesOutput = z.infer<typeof proposeCategoriesOutput>

export const applyCategoriesInput = z.object({
  categories: z
    .array(onboardingCategory)
    .min(1, "Deja al menos una categoría")
    .max(30, "Máximo 30 categorías")
    .refine(
      (list) =>
        new Set(list.map((c) => c.name.trim().toLowerCase())).size ===
        list.length,
      "Hay categorías con el mismo nombre"
    ),
})

export const onboardingStatus = z.object({
  completed: z.boolean(),
  aiAvailable: z.boolean(),
  outlookAvailable: z.boolean(),
  gmailAvailable: z.boolean().optional(),
})
export type OnboardingStatus = z.infer<typeof onboardingStatus>

export const SCAN_LOOKBACK_MONTHS = 3
