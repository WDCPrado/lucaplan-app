import { z } from "zod"

const id = z.string().trim().min(1).max(200)
const text = (max: number, message: string) => z.string().trim().min(1, message).max(max)

export const thirdPartyTarget = {
  fundId: id.optional(),
  party: text(120, "Escribe de quién es la plata").optional(),
  purpose: text(200, "Escribe para qué es la plata").optional(),
}
export const thirdPartyEvidence = text(500, "Escribe el respaldo, por ejemplo el comprobante o el mensaje")

type Target = { fundId?: string; party?: string; purpose?: string }
export const oneThirdPartyTarget: [(value: Target) => boolean, { path: string[]; error: string }] = [
  (value) => (value.fundId ? !value.party && !value.purpose : !!value.party && !!value.purpose),
  { path: ["fundId"], error: "Elige un fondo existente o indica el tercero y el propósito de uno nuevo" },
]

export const classifyThirdPartySchema = z
  .strictObject({ ...thirdPartyTarget, evidence: thirdPartyEvidence })
  .refine(...oneThirdPartyTarget)
export type ClassifyThirdPartyInput = z.infer<typeof classifyThirdPartySchema>

export const spendThirdPartySchema = z.strictObject({
  fundId: id,
  amount: z.number().positive("El monto debe ser mayor que cero").max(1e12),
  evidence: thirdPartyEvidence,
})
export type SpendThirdPartyInput = z.infer<typeof spendThirdPartySchema>

export const voidThirdPartySchema = z.strictObject({
  reason: text(300, "Escribe por qué lo quitas"),
})
