export const APP_TZ = "America/Santiago"

const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

export function todayKey(now: Date = new Date()): string {
  return dayKeyFmt.format(now)
}
