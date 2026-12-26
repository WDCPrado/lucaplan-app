// Adapter Prisma de la anticipación del recordatorio de vencimientos: clave `due_days` de los
// ajustes de cada persona; un valor corrupto se trata como "sin configurar".
import type { DueReminderRepository } from "../../../domain/notifications/due-reminder.domain.ts"
import { userSettingRepository } from "./user-settings.infrastructure.ts"

const KEY = "due_days"

export const dueReminderRepository: DueReminderRepository = {
  async getDays(userId) {
    const value = (await userSettingRepository.list(userId))[KEY]
    const days = value ? Number(value) : NaN
    return Number.isInteger(days) ? days : null
  },

  setDays: (userId, days) => userSettingRepository.upsert(userId, { [KEY]: String(days) }),
}
