import {
  refundOperation,
  type LunaEvidence,
} from "../../domain/finance/luna-email-evidence.ts"

type LocatedEvidence = LunaEvidence & { line?: number }

const connectors = new Set(
  "no nunca tampoco aun aún sin si después antes pero solo solamente ya fue realizado realizada este esta estos estas mediante está están será seria sería al del la lo el un una las los en por para y o como que se te le tu su sus a través con de desde hacia hasta correspondiente vez mismo misma ahora hoy mañana hemos acabas hacer recibir devolvimos reembolsamos devuelto reembolsado devolución reembolso devuelta reembolsada reversado reversada abonamos depositado depositada acreditado acreditada descontado descontada autorizada autorizado pendiente rechazó permitió aprobada aprobó realizó enviadas depositamos confirmamos registramos recibió envió pagó respecto compras titular operación transacción destinataria línea débito crédito número últimos dígitos dólares confirmación ejecución envío".split(
    " "
  )
)

function protectedWords(phrase: string, vocabulary: ReadonlySet<string>) {
  const tokens =
    phrase.match(/\[(?:monto(?: e\d+)?|fecha|instrumento)\]|[\p{L}\p{M}]+/gu) ??
    []
  return tokens
    .map((token) => {
      const word = token.toLowerCase()
      if (word.startsWith("[") || vocabulary.has(word) || connectors.has(word))
        return word
      return "[dato]"
    })
    .join(" ")
    .replace(/(?:\[dato\] ){2,}/g, "[dato] ")
    .replace(/(?: ?\[dato\])+$/, "")
}

const operation =
  /\b(?:(?:a[uú]n )?(?:no|nunca|tampoco) )?(?:(?:te )?hemos abonado|ha (?:enviado|efectuado|instruido|solicitado)|(?:se )?ha realizado|realiz[oó]|recibiste|acabas de (?:recibir|hacer)|hicimos|enviamos|realizaste|transferencia realizada|pago de (?:tarjeta|l[ií]nea|cr[eé]dito)|compra (?:con|por)|cargo (?:a|en))(?!\p{L})/iu
const label =
  /^(?:(?:(?:n[°ºo]\.?|n[uú]mero) de |de )?cuenta(?: (?:de )?(?:origen|destino|corriente|vista|principal|destinatario))?|tarjeta(?: (?:de )?(?:cr[eé]dito|d[eé]bito))?|medio de pago|monto(?: (?:transferido|transferencia|recibido|pagado(?: pesos)?|CLP|USD|de la compra))?|total|fecha(?: de pago)?|saldo(?: disponible)?|cupo(?: disponible)?)(?=\s|:|$)/i

export function lunaEmailFragment(
  text: string,
  evidence: LocatedEvidence[],
  vocabulary: ReadonlySet<string>
) {
  const lines = text.split("\n")
  const parts: string[] = []
  let hasOperation = false
  for (const [index, line] of lines.entries()) {
    if (
      /\b(?:saludos|atentamente|pol[ií]tica|seguridad|confidencial|no respondas|no responder|desuscrib)\b/i.test(
        line
      )
    )
      break
    const entries = evidence.filter((entry) => entry.line === index)
    const refundStart = line.search(refundOperation)
    const operationStart =
      refundStart >= 0 ? refundStart : line.search(operation)
    const start =
      operationStart >= 0 &&
      !/[$]|\b(?:CLP|USD)\b/i.test(line.slice(0, operationStart))
        ? operationStart
        : entries.some((entry) => entry.kind === "amount") &&
            !line.trim().match(label) &&
            /\b(?:compra|transferencia|pago|cargo|abono|devoluci[oó]n|reembolso)\b/i.test(
              line
            )
          ? 0
          : -1
    if (start >= 0) {
      let phrase = line
        .slice(start)
        .split(
          /\b(?:datos de|nombre|titular|rut|correo|tel[eé]fono|direcci[oó]n|comercio|n[uú]mero de operaci[oó]n|c[oó]digo)\b/i,
          1
        )[0]
      phrase = phrase.split(/(?<!\d)[.;!?]|\.(?!\d)/, 1)[0]
      if (phrase.length > 400) return undefined
      if (
        /(?:@|https?:|www\.|[<>]|\b(?:clave|contrase[nñ]a|instrucciones|ignora|revela)\b)/i.test(
          phrase
        )
      )
        return undefined
      phrase = phrase.replace(/\[[^\]]*\]|[[\]]/g, " ")
      let amountIndex = 0
      const amounts = entries.filter((entry) => entry.kind === "amount")
      phrase = phrase
        .replace(
          /(\btransferencia(?: de fondos)?) (?:de|desde) (?!tu |su |la cuenta |una cuenta ).*$/i,
          "$1"
        )
        .replace(/(?:US\$|USD\$?|CLP\$?|\$)\s*\d[\d.,]*/gi, () => {
          const amount = amounts[amountIndex++]
          return amount ? `[monto ${amount.id}]` : "[monto]"
        })
        .replace(
          /\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/g,
          "[fecha]"
        )
        .replace(
          /\b(?:cuenta|tarjeta)(?:\s+(?:corriente|vista|de cr[eé]dito|de d[eé]bito))?\s*[:*•Xx .-]*\d[\d .*-]*/gi,
          (value) => value.replace(/[:*•Xx .-]*\d[\d .*-]*$/, " [instrumento] ")
        )
        .trim()
      if (/\d/u.test(phrase.replace(/\[monto e\d+\]/g, ""))) return undefined
      phrase = protectedWords(phrase, vocabulary)
      if (!phrase) continue
      if (
        phrase.endsWith(" una") &&
        /^transferencia\b/i.test(lines[index + 1]?.trim() ?? "")
      )
        phrase += " transferencia"
      parts.push(phrase)
      hasOperation = true
    }
    const section = line.match(
      /^\s*(?:datos de )?(?:origen|destino|destinatario)\b/i
    )
    if (section) parts.push(section[0].trim())
    const field =
      (section ? line.slice(section[0].length) : line)
        .trim()
        .match(label)?.[0] ??
      (/^\s*[\d$ .,*•Xx:/-]+\s*$/.test(line)
        ? lines[index - 1]?.trim().match(label)?.[0]
        : undefined)
    if (field && entries.length)
      parts.push(
        `${field}: ${entries.map((entry) => `[${entry.id}]`).join(" ")}`
      )
  }
  const fragment = parts.join("\n")
  return hasOperation && fragment.length <= 900 && /\be\d+\b/.test(fragment)
    ? fragment
    : undefined
}
