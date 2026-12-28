
export const PACE_FREQUENCIES = ["daily", "weekly"] as const
export type PaceFrequency = (typeof PACE_FREQUENCIES)[number]

export const DEFAULT_PACE_FREQUENCY: PaceFrequency = "weekly"

export class InvalidPaceFrequencyError extends Error {
  constructor() {
    super(`La frecuencia debe ser una de: ${PACE_FREQUENCIES.join(", ")}`)
    this.name = "InvalidPaceFrequencyError"
  }
}

export interface PaceFrequencyRepository {
  get(userId: string): Promise<PaceFrequency | null>
  set(userId: string, frequency: PaceFrequency): Promise<void>
}
