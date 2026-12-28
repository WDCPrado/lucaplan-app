import { z } from "zod"
import { Money, type CurrencyCode } from "../../arch/v1/domain/finance/money.ts"

const MAX_AMOUNT = 1e12
export const reimbursementCurrency = z.enum(["CLP", "USD"]).default("CLP")

export const exactReimbursementAmount: [
  (value: { amount: number; currency: CurrencyCode }) => boolean,
  { path: string[]; error: string },
] = [
  (value) =>
    value.amount > MAX_AMOUNT || Money.of(value.amount, value.currency).toMajor() === value.amount,
  { path: ["amount"], error: "El importe es en pesos enteros o en dólares con hasta 2 decimales" },
]

export const linkReimbursementSchema = z
  .strictObject({
    expenseId: z.string().trim().min(1).max(200),
    amount: z.number().positive("El importe debe ser mayor a cero").max(MAX_AMOUNT),
    currency: reimbursementCurrency,
  })
  .refine(...exactReimbursementAmount)
export type LinkReimbursementInput = z.infer<typeof linkReimbursementSchema>
