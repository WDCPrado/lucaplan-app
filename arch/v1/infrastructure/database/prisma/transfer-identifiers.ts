import type { EmailEvent } from "../../../application/finance-use-cases/bank-email-map.ts"
import { deriveVerifier } from "../../crypto/secret-crypto.ts"

// Identifica el abono creado a partir del comprobante de la cuenta de origen.
export const OWN_CREDIT_PREFIX = "email:own:"

export const numberHash = (userId: string, number: string) =>
  deriveVerifier("transfer-account-v1", JSON.stringify([userId, number]))
export const rutHash = (userId: string, rut: string) =>
  deriveVerifier("transfer-rut-v1", JSON.stringify([userId, rut]))

export function destinationFields(
  userId: string,
  destination: NonNullable<EmailEvent["destination"]>
) {
  return {
    destinationBank: destination.bankKey,
    destinationHash: numberHash(userId, destination.accountNumber),
    destinationLast4: destination.accountNumber.slice(-4),
    destinationRutHash: destination.rut
      ? rutHash(userId, destination.rut)
      : null,
  }
}
