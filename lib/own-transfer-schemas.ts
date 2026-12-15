import { z } from "zod"
import {
  normalizeRut,
  normalizeAccount,
} from "../arch/v1/domain/finance/own-transfer.ts"

export const ownTransferRutSchema = z
  .string()
  .max(12)
  .transform((value, ctx) => {
    const normalized = normalizeRut(value)
    if (normalized !== null) return normalized
    ctx.addIssue({
      code: "custom",
      message: "Ingresa un RUT válido con su dígito verificador",
    })
    return z.NEVER
  })

export const ownTransferAccountNumberSchema = z
  .string()
  .max(64)
  .transform((value, ctx) => {
    const normalized = normalizeAccount(value)
    if (normalized !== null) return normalized
    ctx.addIssue({
      code: "custom",
      message: "Ingresa un número de cuenta bancaria válido",
    })
    return z.NEVER
  })

const id = z.string().trim().min(1, "Selecciona una cuenta válida")
const bankKey = z.enum(["bancochile", "machbank", "bice"], {
  error: "Selecciona un banco",
})
export const ownTransferActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rut"), rut: ownTransferRutSchema }),
  z.object({
    action: z.literal("register"),
    bankKey,
    accountNumber: ownTransferAccountNumberSchema,
    accountId: id.nullable(),
  }),
  z.object({
    action: z.literal("confirm"),
    transactionId: id,
    accountId: id.nullable(),
  }),
  z.object({
    action: z.literal("review"),
    transactionIds: z.array(id).min(1).max(500),
    decision: z.enum(["apply", "skip"]),
  }),
  z.object({ action: z.literal("scan") }),
])

export type OwnTransferAction = z.output<typeof ownTransferActionSchema>
export type OwnTransferView = {
  hasRut: boolean
  hasAmbiguous: boolean
  accounts: {
    id: string
    name: string
    bankKey: string
    last4: string | null
  }[]
  targets: { bankKey: string; last4: string; accountId: string | null }[]
  suggestions: { transactionId: string; bankKey: string; last4: string }[]
  history: {
    id: string
    bankKey: string
    last4: string
    source: string
    date: string
    amount: number
  }[]
}
