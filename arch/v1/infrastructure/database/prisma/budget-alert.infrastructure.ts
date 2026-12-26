// Adapter Prisma de los umbrales de alerta del presupuesto: clave `budget_alerts` de los ajustes de
// cada persona, como lista de porcentajes ("80,100"). El % es único, así que también es su id.
import {
  DEFAULT_ALERT_PERCENTS,
  type BudgetAlertRepository,
} from "../../../domain/notifications/budget-alert.domain.ts"
import { userSettingRepository } from "./user-settings.infrastructure.ts"

const KEY = "budget_alerts"
const toAlert = (percent: number) => ({ id: String(percent), percent })

async function read(userId: string): Promise<number[]> {
  const value = (await userSettingRepository.list(userId))[KEY]
  if (value === undefined) return DEFAULT_ALERT_PERCENTS
  return value.split(",").filter(Boolean).map(Number).filter(Number.isInteger)
}

// ponytail: leer y escribir no van en una transacción; dos cambios a la vez de la misma persona
// dejan el último. La pantalla los manda de a uno.
const write = (userId: string, percents: number[]) =>
  userSettingRepository.upsert(userId, { [KEY]: [...new Set(percents)].sort((a, b) => a - b).join(",") })

export const budgetAlertRepository: BudgetAlertRepository = {
  list: async (userId) => (await read(userId)).map(toAlert),

  async save(userId, { id, percent }) {
    await write(userId, [...(await read(userId)).filter((p) => String(p) !== id), percent])
    return toAlert(percent)
  },

  async delete(userId, id) {
    await write(userId, (await read(userId)).filter((p) => String(p) !== id))
  },
}
