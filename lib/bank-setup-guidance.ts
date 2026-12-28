
export function refComplete(value: string): boolean {
  return value.replace(/\D/g, "").length >= 4
}

export type SetupCard = {
  ref: string
  national: boolean
  international: boolean
}

export type SetupForm = {
  debitOnly?: boolean
  checkingRef: string | null
  cards: SetupCard[]
}

function refsIncompletos({ checkingRef, cards }: SetupForm): boolean {
  return (
    (checkingRef !== null && !refComplete(checkingRef)) ||
    cards.some((card) => !refComplete(card.ref))
  )
}

const FALTAN_DIGITOS = "Escribe los últimos 4 dígitos de cada cuenta y tarjeta."

export function confirmBlocker(form: SetupForm): string | null {
  if (form.checkingRef === null && form.cards.length === 0)
    return form.debitOnly
      ? "Agrega tu cuenta para poder importar."
      : "Agrega tu cuenta corriente o tu tarjeta para poder importar."
  if (refsIncompletos(form))
    return form.debitOnly
      ? "Escribe los últimos 4 dígitos de tu tarjeta de débito."
      : FALTAN_DIGITOS
  if (form.cards.some((card) => !card.national && !card.international))
    return "Enciende el cupo nacional o el internacional de cada tarjeta."
  return null
}

export type ScanCandidate =
  | { kind: "checking"; ref: string; last4: string; movementCount: number }
  | {
      kind: "credit_card"
      last4: string
      currencies: ("CLP" | "USD")[]
      movementCount: number
    }

export function proposedChecking(scan: {
  candidates: readonly ScanCandidate[]
  primaryCheckingCount: number
}): { ref: string; movementCount: number } | null {
  const numerada = scan.candidates.find((c) => c.kind === "checking")
  if (numerada)
    return { ref: numerada.ref, movementCount: numerada.movementCount }
  if (scan.primaryCheckingCount > 0)
    return { ref: "", movementCount: scan.primaryCheckingCount }
  return null
}

export type ScanFacts = {
  bankName: string
  totalMessages: number
  primaryCheckingCount: number
}

export function scanGuidance(
  scan: ScanFacts,
  { checkingRef, cards, debitOnly }: SetupForm
): string | null {
  if (
    scan.primaryCheckingCount > 0 &&
    (checkingRef === null || !refComplete(checkingRef))
  ) {
    const movs = plural(scan.primaryCheckingCount, "movimiento", "movimientos")
    return (
      `${scan.bankName} no escribe el número de cuenta en ${movs}: sus avisos dicen solo ` +
      `«tu cuenta principal». Completa los últimos 4 de tu tarjeta de débito y quedan asociados. ` +
      `Sin una cuenta confirmada esos movimientos se omiten y no se categorizan.`
    )
  }
  if (scan.totalMessages === 0)
    return (
      `No hay avisos de ${scan.bankName} en este correo. Revisa que sea el banco correcto y que ` +
      `sus notificaciones por correo estén activadas. Si es el correcto, agrega tu ` +
      `${debitOnly ? "cuenta" : "cuenta o tarjeta"}: los movimientos que lleguen después quedan asociados.`
    )
  if (checkingRef !== null || cards.length > 0) return null
  const ninguno =
    scan.totalMessages === 1
      ? "El único correo revisado no identifica"
      : `Ninguno de los ${scan.totalMessages} correos revisados identifica`
  return (
    `${ninguno} ${debitOnly ? "tu cuenta" : "una cuenta o tarjeta"} de ${scan.bankName}. ` +
    `Agrégala con ${debitOnly ? "los últimos 4 dígitos de tu tarjeta de débito" : "sus últimos 4 dígitos"} para que sus movimientos se importen.`
  )
}

export const DISCONNECT_BANK =
  "Dejaremos de leer sus avisos y ocultaremos sus cuentas. Tus movimientos se conservan, y si lo " +
  "conectas de nuevo sus cuentas vuelven con su historia. Sus recurrentes y cuotas siguen en tu plan."

export function plural(n: number, singular: string, varios: string): string {
  return `${n} ${n === 1 ? singular : varios}`
}
