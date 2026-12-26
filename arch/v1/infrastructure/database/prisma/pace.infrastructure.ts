// Adapter Prisma de la frecuencia del ritmo de gasto: clave `pace_frequency` de los ajustes de cada
// persona; un valor corrupto se trata como "sin configurar".
import {
  PACE_FREQUENCIES,
  type PaceFrequency,
  type PaceFrequencyRepository,
} from "../../../domain/finance/pace.domain.ts"
import { userSettingRepository } from "./user-settings.infrastructure.ts"

const KEY = "pace_frequency"

export const paceFrequencyRepository: PaceFrequencyRepository = {
  async get(userId) {
    const value = (await userSettingRepository.list(userId))[KEY] ?? ""
    return (PACE_FREQUENCIES as readonly string[]).includes(value) ? (value as PaceFrequency) : null
  },

  set: (userId, frequency) => userSettingRepository.upsert(userId, { [KEY]: frequency }),
}

// Deps listos para inyectar (mismo criterio que push-deps).
export const paceDeps = { paceFrequency: paceFrequencyRepository }
