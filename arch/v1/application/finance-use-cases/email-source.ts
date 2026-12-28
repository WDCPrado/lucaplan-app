import type { EmailBankLink } from "../../domain/finance/email-connection.domain.ts"
import {
  compareInstrument,
  matchSource,
  type Instrument,
} from "../../domain/finance/email-source.ts"
import { BANK_EMAIL_REGISTRY } from "./bank-email-registry.ts"
import type { EmailSetupStore, EmailStoredAccount } from "./email-connection-use-cases.ts"
import type { EmailEvent, EmailInstrumentRef } from "./bank-email-map.ts"
import type { InstrumentCandidate } from "./bancochile-email-candidates.ts"

import {
  EmailConnectionNotFoundError,
  EmailSetupStateError,
  type EmailBankLinkRepository,
  type EmailMailboxRepository,
  type EmailSourceChange,
  type EmailSourceStore,
} from "../../domain/finance/email-connection.domain.ts"

export async function changeEmailSource(
  deps: {
    links: EmailBankLinkRepository
    mailboxes: EmailMailboxRepository
    sources: EmailSourceStore
  },
  userId: string,
  change: EmailSourceChange
) {
  const [link, origin, destination] = await Promise.all([
    deps.links.findById(change.linkId),
    deps.mailboxes.findById(change.fromMailboxId),
    deps.mailboxes.findById(change.toMailboxId),
  ])
  if (
    link?.userId !== userId ||
    origin?.userId !== userId ||
    destination?.userId !== userId
  )
    throw new EmailConnectionNotFoundError()
  if (!link.bankId || link.status !== "active" || link.mailboxId !== origin.id)
    throw new EmailSetupStateError(
      "La conexión cambió. Actualiza la lista de correos."
    )
  if (origin.id === destination.id || destination.status !== "active")
    throw new EmailSetupStateError("Elige otro correo con autorización activa.")
  await deps.sources.move(userId, change)
}

export function identity(
  ref: Exclude<EmailInstrumentRef, { kind: "primary_checking" }>
): Instrument {
  return ref.kind === "checking"
    ? { kind: ref.kind, ref: ref.ref }
    : { kind: ref.kind, ref: ref.last4 }
}

export async function sourceInstruments(
  store: Pick<EmailSetupStore, "listInstruments">,
  link: EmailBankLink
) {
  if (!link.bankId) return []
  const { accounts } = await store.listInstruments(link.bankId)
  return accountIdentities(accounts)
}

export const last4Of = (account: Pick<EmailStoredAccount, "cardLast4" | "externalRef">) =>
  account.cardLast4 ?? (account.externalRef.length >= 4 ? account.externalRef.slice(-4) : null)

export type DigitsKind = "card" | "account"

export function digitsKind(account: {
  accountType: string
  cardLast4: string | null
  externalRef: string
  provider: string
}): DigitsKind {
  if (account.accountType === "credit_card") return "card"
  if (account.accountType !== "checking") return "account"
  const typedCard = BANK_EMAIL_REGISTRY.find((bank) => bank.key === account.provider)?.debitOnly && account.externalRef.length === 4
  const fromAccount = account.externalRef !== "" &&
    (account.cardLast4 === null || account.externalRef.endsWith(account.cardLast4))
  return fromAccount && !typedCard ? "account" : "card"
}

export function accountIdentities(accounts: EmailStoredAccount[]) {
  const result: Instrument[] = []
  for (const account of accounts) {
    if (account.accountType === "checking" && account.externalRef)
      result.push({ kind: "checking", ref: account.externalRef })
    if (account.accountType === "credit_card" && account.cardLast4)
      result.push({ kind: "credit_card", ref: account.cardLast4 })
  }
  return result
}

export function sourceForEvent(
  sources: { link: EmailBankLink; instruments: Instrument[] }[],
  mailboxId: string,
  event: Pick<EmailEvent, "instrument" | "receivedAt" | "cashLeg">
) {
  const ref = event.instrument
  if (!ref) return null
  const owner = matchSource(sources, mailboxId,
    ref.kind === "primary_checking" ? ref.kind : identity(ref)
  )
  // El buzón actual no acredita de quién eran los avisos sin número antes
  // de un traslado, incluso si la cuenta que quedó en él nunca se movió.
  if (
    owner && ref.kind === "primary_checking" &&
    sources.some(({ link }) => link.sourceChangedAt && event.receivedAt <= link.sourceChangedAt)
  ) return null
  if (event.cashLeg && owner !== matchSource(sources, mailboxId, {
    kind: "checking", ref: event.cashLeg.ref,
  })) return null
  return owner
}

export async function findConflicts(
  store: EmailSetupStore,
  link: EmailBankLink,
  candidates: InstrumentCandidate[]
) {
  const links = (await store.listActiveLinks?.(link.userId)) ?? []
  const conflicts = []
  for (const other of links) {
    if (
      other.bankProvider !== link.bankProvider ||
      other.mailboxId === link.mailboxId
    )
      continue
    const instruments = await sourceInstruments(store, other)
    for (const [candidateIndex, candidate] of candidates.entries()) {
      const matches = instruments.map((i) =>
        compareInstrument(i, identity(candidate))
      )
      if (matches.every((m) => m === "different")) continue
      conflicts.push({
        candidateIndex,
        linkId: other.id,
        fromMailboxId: other.mailboxId,
        kind: candidate.kind,
        last4: candidate.last4,
        ambiguous: !matches.includes("same"),
      })
    }
  }
  return conflicts
}

export async function checkAccountConflict(
  deps: { links: EmailBankLinkRepository; store: EmailSetupStore },
  userId: string,
  linkId: string,
  ref: string
) {
  const link = await deps.links.findById(linkId)
  if (link?.userId !== userId || link.bankId)
    throw new EmailConnectionNotFoundError()
  const conflicts = await findConflicts(deps.store, link, [
    { kind: "checking", ref, last4: ref.slice(-4), movementCount: 0 },
  ])
  return { conflicts }
}
