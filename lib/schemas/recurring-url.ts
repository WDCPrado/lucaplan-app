import { z } from "zod"

export const RECURRING_URL_MAX = 2048
export const RECURRING_INPUT_MAX = 4096
const message = "Escribe un enlace válido, como https://www.enel.cl"
const hasScheme = /^[a-z][a-z\d+.-]*:(?!\d)/i
const linkInText =
  /(?<![@\p{L}\d.-])(?:https?:\/\/)?(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}{2,}(?::\d{1,5})?(?:[/?#][^\s]*)?/iu
const TRAILING = ".,;:!?)]}»\"'’"
function trimTrailing(text: string): string {
  let end = text.length
  while (end > 0 && TRAILING.includes(text[end - 1])) end--
  return text.slice(0, end)
}

export const recurringUrlSchema = z
  .string()
  .max(RECURRING_INPUT_MAX, message)
  .nullish()
  .transform((value, ctx): string | null => {
    const trimmed = value?.trim() ?? ""
    if (!trimmed) return null
    const explicit =
      !/\s/.test(trimmed) && hasScheme.test(trimmed) && !/^https?:\/\//i.test(trimmed)
    const found = explicit ? null : trimTrailing(trimmed.match(linkInText)?.[0] ?? "")
    const url = !found ? "" : /^https?:\/\//i.test(found) ? found : `https://${found}`
    let protocol: string
    try {
      protocol = new URL(url).protocol
    } catch {
      protocol = ""
    }
    if (
      (protocol !== "http:" && protocol !== "https:") ||
      url.length > RECURRING_URL_MAX
    ) {
      ctx.addIssue({ code: "custom", message })
      return z.NEVER
    }
    return url
  })

export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}
