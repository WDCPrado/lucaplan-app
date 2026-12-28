import {
  DEFAULT_PACE_FREQUENCY,
  InvalidPaceFrequencyError,
  PACE_FREQUENCIES,
  type PaceFrequency,
  type PaceFrequencyRepository,
} from "../../domain/finance/pace.domain.ts"

export type PaceDeps = { paceFrequency: PaceFrequencyRepository }

export async function getPaceFrequency(deps: PaceDeps, userId: string): Promise<PaceFrequency> {
  return (await deps.paceFrequency.get(userId)) ?? DEFAULT_PACE_FREQUENCY
}

export async function setPaceFrequency(
  deps: PaceDeps,
  userId: string,
  frequency: string
): Promise<PaceFrequency> {
  if (!(PACE_FREQUENCIES as readonly string[]).includes(frequency))
    throw new InvalidPaceFrequencyError()
  await deps.paceFrequency.set(userId, frequency as PaceFrequency)
  return frequency as PaceFrequency
}
