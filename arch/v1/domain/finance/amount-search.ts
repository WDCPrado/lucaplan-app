
export function amountDigits(s: string): string {
  return s.replace(/\D/g, "")
}

const MAX_DIGITS = 12

export function amountPrefixRanges(
  digits: string
): { gte: number; lt: number }[] {
  if (!digits || digits.length > MAX_DIGITS) return []
  if (digits.length > 1 && digits[0] === "0") return []
  const v = Number(digits)
  const ranges: { gte: number; lt: number }[] = []
  for (let total = digits.length; total <= MAX_DIGITS; total++) {
    const p = 10 ** (total - digits.length)
    ranges.push({ gte: v * p, lt: (v + 1) * p })
  }
  return ranges
}
