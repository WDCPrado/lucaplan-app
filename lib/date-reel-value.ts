/** UI SDK marks out-of-bounds values invalid but still emits them; never persist those values. */
export function isReelDate(
  value: string | null,
  min?: string,
  max?: string
): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T12:00:00Z`)
  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value &&
    (!min || value >= min) &&
    (!max || value <= max)
  )
}

export function isReelTime(value: string | null): value is string {
  return value !== null && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
}
