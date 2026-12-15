// Identidades canónicas; los parsers las usan en memoria y la persistencia recibe hashes.
export function normalizeRut(value: string): string | null {
  const compact = value.trim().replace(/\./g, "").toUpperCase()
  const match = compact.match(/^(\d{7,8})-?([\dK])$/)
  if (!match) return null
  const [, number, dv] = match
  let sum = 0
  let factor = 2
  for (const digit of [...number].reverse()) {
    sum += Number(digit) * factor
    factor = factor === 7 ? 2 : factor + 1
  }
  const remainder = 11 - (sum % 11)
  const expected =
    remainder === 11 ? "0" : remainder === 10 ? "K" : String(remainder)
  return dv === expected ? `${number}-${dv}` : null
}

export function normalizeAccount(value: string): string | null {
  if (!/^[\d\s.-]+$/.test(value)) return null
  const number = value.replace(/[\s.-]/g, "").replace(/^0+/, "")
  return number.length >= 5 ? number : null
}

export function destinationBank(value: string): string | null {
  const name = value.trim().toLowerCase().replace(/\s+/g, " ")
  if (
    /^(?:banco de chile(?:\s*-\s*edwards\s*-\s*credichile)?|bancochile)$/.test(
      name
    )
  )
    return "bancochile"
  if (/^(?:(?:banco )?bci\s*[/-]\s*)?mach(?:bank)?$/.test(name))
    return "machbank"
  if (/^(?:banco )?bice$/.test(name)) return "bice"
  return null
}

export function resolveOwnTransfer(
  sourceId: string,
  dest: { bankKey: string; numberHash: string; rutHash: string | null },
  targets: Array<{
    bankKey: string
    numberHash: string
    accountId: string | null
  }>,
  ownerRutHash: string | null
): "expense" | "suggest" | "own" {
  if (dest.rutHash && ownerRutHash && dest.rutHash !== ownerRutHash)
    return "expense"
  const matches = targets.filter(
    (target) =>
      target.bankKey === dest.bankKey && target.numberHash === dest.numberHash
  )
  if (matches.length > 0)
    return matches.length === 1 && matches[0].accountId !== sourceId
      ? "own"
      : "expense"
  return dest.rutHash && dest.rutHash === ownerRutHash ? "suggest" : "expense"
}
