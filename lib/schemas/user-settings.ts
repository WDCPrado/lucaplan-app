import { z } from "zod"

const GLASS_MSG = "El nivel de vidrio va de 0 a 4."

export const userSettingsSchema = z.object({
  glassLevel: z.number().int(GLASS_MSG).min(0, GLASS_MSG).max(4, GLASS_MSG),
  theme: z.enum(["light", "dark", "system"], "Tema inválido."),
})

export type UserSettings = z.infer<typeof userSettingsSchema>

export const userSettingsPatchSchema = userSettingsSchema
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "No hay cambios que guardar.",
  })

export type UserSettingsPatch = z.infer<typeof userSettingsPatchSchema>

export const USER_SETTINGS_DEFAULTS: UserSettings = {
  glassLevel: 2,
  theme: "dark",
}
