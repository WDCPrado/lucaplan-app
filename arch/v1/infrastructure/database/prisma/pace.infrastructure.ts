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

export const paceDeps = { paceFrequency: paceFrequencyRepository }
