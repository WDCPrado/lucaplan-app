import { EmailSetupStateError } from "./email-connection.domain.ts"

export type Instrument = { kind: "checking" | "credit_card"; ref: string }

export function instrumentFromExternalId(id: string | null): Instrument | null {
  const match = id?.match(/^email:[^:]+:(acct|card):(\d{4,})$/)
  return match
    ? { kind: match[1] === "acct" ? "checking" : "credit_card", ref: match[2] }
    : null
}

// Una terminación es evidencia parcial. No mezclar dos números completos por compartirla.
export function compareInstrument(a: Instrument, b: Instrument) {
  if (a.kind !== b.kind) return "different"
  if (a.ref === b.ref) return "same"
  if (a.kind === "credit_card") return "different"
  if (a.ref.length === 4 || b.ref.length === 4)
    return a.ref.slice(-4) === b.ref.slice(-4) ? "ambiguous" : "different"
  return a.ref.replace(/^0+/, "") === b.ref.replace(/^0+/, "")
    ? "same"
    : "different"
}

export function assertNewInstruments(
  incoming: Instrument[],
  existing: Instrument[]
) {
  for (const [index, instrument] of incoming.entries()) {
    for (const previous of existing.concat(incoming.slice(0, index))) {
      const match = compareInstrument(instrument, previous)
      if (match === "different") continue
      const ending = instrument.ref.slice(-4)
      throw new EmailSetupStateError(
        match === "same"
          ? `Ya existe una conexión para •••• ${ending}. Para cambiar el correo, usa la conexión existente.`
          : `No se puede distinguir la cuenta •••• ${ending}. Revisa el número completo antes de conectarla.`
      )
    }
  }
}

// Cuenta de una conexión anterior que vuelve a conectarse. Una terminación compartida no basta para
// unir historias: se pide escribirla como antes.
export function hiddenAccountFor<T extends { externalId: string | null }>(
  incoming: Instrument | null,
  hidden: T[]
): T | null {
  if (!incoming) return null
  const matches = hidden.map((account) => {
    const previous = instrumentFromExternalId(account.externalId)
    return { account, previous, match: previous && compareInstrument(incoming, previous) }
  })
  const same = matches.find((m) => m.match === "same")
  if (same) return same.account
  const ref = matches.find((m) => m.match === "ambiguous")?.previous?.ref
  if (ref)
    throw new EmailSetupStateError(
      `Ya conectaste antes la cuenta •••• ${ref.slice(-4)}. Escribe ${ref.length === 4 ? "solo sus últimos 4 dígitos" : "su número completo"} para recuperar su historia.`
    )
  return null
}

// Entre buzones solo se sugiere un cambio. Los pagos de cuenta principal sin número
// se resuelven exclusivamente entre las cuentas del buzón que recibió el aviso.
export function matchSource<T extends { mailboxId: string }>(
  sources: { link: T; instruments: Instrument[] }[],
  mailboxId: string,
  instrument: Instrument | "primary_checking" | null
) {
  if (!instrument) return null
  const matches = sources.filter(({ link, instruments }) =>
    instrument === "primary_checking"
      ? link.mailboxId === mailboxId &&
        instruments.some((i) => i.kind === "checking")
      : instruments.some(
          (i) => compareInstrument(i, instrument) !== "different"
        )
  )
  return matches.length === 1 ? matches[0].link : null
}

export type PriorNotice = {
  externalId: string | null
  bankReceivedAt: Date | null
  description: string
  amount: string
  currency: string
  direction: string
}

// Solo los avisos sin identificador bancario estable pueden cambiar de identidad
// con el proveedor. En el cruce se omite el par dudoso completo, incluidas ambas
// patas de un pago. Una compra posterior del mismo monto sigue siendo válida.
export function possibleCopy(
  notice: PriorNotice & { externalId: string; bankReceivedAt: Date },
  changedAt: Date,
  previous: PriorNotice[]
) {
  if (!/^email:(mid|gid):/.test(notice.externalId)) return false
  return previous.some(
    (p) =>
      p.externalId !== notice.externalId &&
      p.description === notice.description &&
      p.amount === notice.amount &&
      p.currency === notice.currency &&
      p.direction === notice.direction &&
      (p.bankReceivedAt
        ? Math.abs(+notice.bankReceivedAt - +p.bankReceivedAt) <= 120_000
        : notice.bankReceivedAt <= changedAt)
  )
}
