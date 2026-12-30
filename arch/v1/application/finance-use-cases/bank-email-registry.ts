import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import type { ParsedEmail } from "./bank-email-map.ts"
import { parseBancoChileEmail } from "./bancochile-email-map.ts"
import { BICE_SENDER, parseBiceEmail } from "./bice-email-map.ts"
import { MACHBANK_SENDERS, parseMachbankEmail } from "./machbank-email-map.ts"

export type BankEmailDefinition = {
  key: string
  name: string
  senders: string[]
  parse: (msg: BankEmailMessage) => ParsedEmail
  debitOnly?: true
}

export const BANCOCHILE: BankEmailDefinition = {
  key: "bancochile",
  name: "Banco de Chile",
  senders: [
    "enviodigital@bancochile.cl",
    "serviciodetransferencias@bancochile.cl",
  ],
  parse: parseBancoChileEmail,
}

export const BICE: BankEmailDefinition = {
  key: "bice",
  name: "Banco BICE",
  senders: [BICE_SENDER],
  parse: parseBiceEmail,
}

export const MACHBANK: BankEmailDefinition = {
  key: "machbank",
  name: "MACHBANK",
  senders: MACHBANK_SENDERS,
  parse: parseMachbankEmail,
  debitOnly: true,
}

export type BankEmailRegistry = readonly BankEmailDefinition[]

export const BANK_EMAIL_REGISTRY: BankEmailRegistry = [
  BANCOCHILE,
  BICE,
  MACHBANK,
]

export function bankByKey(
  key: string,
  registry: BankEmailRegistry = BANK_EMAIL_REGISTRY
): BankEmailDefinition {
  const bank = registry.find((b) => b.key === key)
  if (!bank) throw new UnknownBankError(key)
  return bank
}

export function routeEmail(
  msg: Pick<BankEmailMessage,"from">,
  registry: BankEmailRegistry = BANK_EMAIL_REGISTRY
): BankEmailDefinition | null {
  const from = msg.from.trim().toLowerCase()
  return registry.find((b) => b.senders.includes(from)) ?? null
}

export class UnknownBankError extends Error {
  constructor(key: string) {
    super(`Banco no soportado: ${key}`)
    this.name = "UnknownBankError"
  }
}
