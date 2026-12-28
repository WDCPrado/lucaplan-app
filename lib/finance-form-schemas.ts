import { z } from "zod"
import {
  ACCOUNT_TYPES,
  CATEGORY_TYPES,
  DIRECTIONS,
  accountHasCard,
} from "../arch/v1/domain/finance/finance.domain.ts"

const number = z.number({ error: "Ingresa un monto válido" })
const text = z.string({ error: "Ingresa un texto válido" })
const nullableText = text.nullable()
const period = {
  year: number
    .int("Año inválido")
    .min(2000, "Año inválido")
    .max(2100, "Año inválido"),
  month: number
    .int("Mes inválido (1–12)")
    .min(1, "Mes inválido (1–12)")
    .max(12, "Mes inválido (1–12)"),
}

export const monthlyBudgetSchema = z.object({
  ...period,
  globalLimit: number
    .int("El límite global debe ser un monto CLP entero ≥ 0")
    .min(0, "El límite global debe ser un monto CLP entero ≥ 0"),
})

export const categoryLimitSchema = z.object({
  categoryId: text,
  year: number,
  month: number,
  limit: number,
})

export const categorySchema = z.object({
  id: text.optional(),
  name: text.refine(
    (value) => Boolean(value.trim()),
    "La categoría necesita un nombre"
  ),
  type: z.enum(CATEGORY_TYPES, { error: "Selecciona ingreso o gasto" }),
  icon: nullableText,
  color: nullableText,
  description: nullableText,
  paceEnabled: z.boolean().optional(),
})

export const accountSchema = z
  .object({
    bankName: text.refine(
      (value) => Boolean(value.trim()),
      "Selecciona un banco"
    ),
    name: text.refine(
      (value) => Boolean(value.trim()),
      "La cuenta necesita un nombre"
    ),
    accountType: z.enum(ACCOUNT_TYPES, {
      error: "Selecciona un tipo de cuenta",
    }),
    currency: z.enum(["CLP", "USD"], { error: "Selecciona una moneda" }),
    balance: number,
    color: nullableText,
    cardLast4: nullableText,
  })
  .superRefine((input, ctx) => {
    if (
      accountHasCard(input.accountType) &&
      (input.cardLast4 ?? "").replace(/\D/g, "").length < 4
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["cardLast4"],
        message:
          "La cuenta requiere los últimos 4 dígitos de la tarjeta (4 dígitos numéricos)",
      })
    }
  })

const transactionFields = {
  categoryId: nullableText,
  description: text,
  date: text.refine(
    (value) => Number.isFinite(new Date(value).getTime()),
    "Selecciona una fecha válida"
  ),
  direction: z.enum(DIRECTIONS, { error: "Selecciona cargo o abono" }),
}
export const transactionSchema = z.object({
  ...transactionFields,
  accountId: text,
  currency: z.enum(["CLP", "USD"], { error: "Selecciona una moneda" }),
  amount: number.positive("El monto debe ser mayor que 0"),
})
export const transactionUpdateSchema = z.object({
  ...transactionFields,
  amount: number,
})

export const transactionEditFormSchema = transactionUpdateSchema.extend({
  amount: transactionSchema.shape.amount,
  description: text.refine(
    (value) => Boolean(value.trim()),
    "El movimiento necesita una descripción"
  ),
})

export type MonthlyBudgetFormValues = z.infer<typeof monthlyBudgetSchema>
export type CategoryLimitFormValues = z.infer<typeof categoryLimitSchema>
export type CategoryFormValues = z.infer<typeof categorySchema>
export type AccountFormValues = z.infer<typeof accountSchema>
export type TransactionFormValues = z.infer<typeof transactionSchema>
export type TransactionUpdateFormValues = z.infer<
  typeof transactionUpdateSchema
>
