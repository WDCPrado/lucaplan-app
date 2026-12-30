const months =
  "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split(
    " "
  )

export function noticeDate(raw: string) {
  const value = raw.trim().toLowerCase()
  const iso = value.match(/^(\d{4})-(\d\d)-(\d\d)$/)
  const parts =
    value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/) ??
    value.match(/^(\d{1,2})\s+(?:de\s+)?([a-z]+)\.?\s+(?:de\s+)?(\d{4})$/)
  if (!iso && !parts) return null
  const year = Number(iso?.[1] ?? parts?.[3])
  const day = Number(iso?.[3] ?? parts?.[1])
  const name = iso?.[2] ?? parts?.[2] ?? ""
  const month = /^\d+$/.test(name)
    ? Number(name)
    : 1 + months.findIndex((m) => m === name || m.slice(0, 3) === name)
  if (
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  )
    return null
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCDate() === day ? date : null
}
