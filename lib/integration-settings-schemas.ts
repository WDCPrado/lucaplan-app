import { z } from "zod"


export const INTEGRATION_KEYS = {
  OPENAI_API_KEY: { group: "openai", secret: true },
  OPENAI_MODEL: { group: "openai", secret: false },
  OUTLOOK_CLIENT_ID: { group: "outlook", secret: false },
  OUTLOOK_CLIENT_SECRET: { group: "outlook", secret: true },
  OUTLOOK_TENANT: { group: "outlook", secret: false },
  GMAIL_CLIENT_ID: { group: "gmail", secret: false },
  GMAIL_CLIENT_SECRET: { group: "gmail", secret: true },
  RESEND_API_KEY: { group: "resend", secret: true },
  RESEND_FROM: { group: "resend", secret: false },
} as const

export type IntegrationKey = keyof typeof INTEGRATION_KEYS
export const integrationKey = z.enum(
  Object.keys(INTEGRATION_KEYS) as [IntegrationKey, ...IntegrationKey[]]
)

export const integrationValue = z
  .string()
  .trim()
  .min(1, "No puede quedar vacío; usa Quitar para borrarla")
  .max(500, "Máximo 500 caracteres")

export const KEYS_WITH_SPACES: readonly IntegrationKey[] = ["RESEND_FROM"]
export const valueFor = (key: IntegrationKey) =>
  KEYS_WITH_SPACES.includes(key)
    ? integrationValue
    : integrationValue.refine((v) => !/\s/.test(v), "No puede tener espacios")

export const updateIntegrationsInput = z
  .object({
    values: z.partialRecord(integrationKey, integrationValue.nullable()),
  })
  .superRefine(({ values }, ctx) => {
    for (const [key, value] of Object.entries(values)) {
      if (value == null) continue
      const result = valueFor(key as IntegrationKey).safeParse(value)
      if (!result.success)
        ctx.addIssue({
          code: "custom",
          path: ["values", key],
          message: result.error.issues[0]?.message ?? "Valor inválido",
        })
    }
  })
export type UpdateIntegrationsInput = z.infer<typeof updateIntegrationsInput>

export const integrationEntry = z.object({
  key: integrationKey,
  source: z.enum(["env", "app", "none"]),
  display: z.string().nullable(),
  updatedAt: z.string().nullable(),
})

export const integrationsStatus = z.object({
  entries: z.array(integrationEntry),
})
export type IntegrationsStatus = z.infer<typeof integrationsStatus>


export const setupStatus = z.object({
  needed: z.boolean(),
  verified: z.boolean(),
  local: z.boolean(),
  missingRequired: z.array(integrationKey),
  integrations: integrationsStatus.nullable(),
})
export type SetupStatus = z.infer<typeof setupStatus>

export const setupVerifyInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{4}-?[A-Z0-9]{4}-?[A-Z0-9]{4}$/, "El código tiene 12 caracteres, como ABCD-EFGH-JKLM"),
})
