import type { BankMailProvider } from "../../domain/finance/email-connection.domain.ts"
import type { Money } from "../../domain/finance/money.ts"
import {
  BANK_EMAIL_REGISTRY,
  routeEmail,
  type BankEmailRegistry,
} from "./bank-email-registry.ts"
import {
  resolveEventTarget,
  type EmailStoredAccount,
} from "./email-connection-use-cases.ts"
import { closedTransferDay } from "../../domain/finance/transfer-review.ts"
import type { EmailEvent } from "./bank-email-map.ts"

export type TransferHistoryDestination = {
  bankKey: string
  accountNumber: string
  rut: string | null
}
export type TransferHistoryScope = {
  userId: string
  bankId: string
  bankProvider: string
  mailboxId: string
  linkId: string
  mailboxUserId: string
  mailboxStatus: string
  linkStatus: string
  lastBalanceReconciledAt: Date | null
  accounts: (EmailStoredAccount & {
    reconciledUntil: Date | null
    externalId?: string | null
  })[]
}
export type TransferHistoryMovement = {
  id: string
  accountId: string
  externalId: string | null
  origin: string
  direction: string
  currency: string
  amount: Money
  date: Date
  bankReceivedAt: Date | null
  reconciliation: unknown
  destinationBank: string | null
  destinationHash: string | null
  destinationLast4: string | null
  destinationRutHash: string | null
  status: string
  isInternal: boolean
  bucketReconciledAt: Date | null
  bucketId: string | null
}
export type TransferHistoryDeps = {
  mail: BankMailProvider
  registry?: BankEmailRegistry
  store: {
    listScopes(userId: string): Promise<TransferHistoryScope[]>
    listMovements(
      userId: string,
      scope: TransferHistoryScope
    ): Promise<TransferHistoryMovement[]>
    saveDestination(
      userId: string,
      scope: TransferHistoryScope,
      movement: TransferHistoryMovement,
      destination: TransferHistoryDestination
    ): Promise<void>
  }
}

export class TransferHistoryError extends Error {
  constructor() {
    super(
      "No se pudo completar la relectura de destinos. Puedes volver a intentarlo."
    )
    this.name = "TransferHistoryError"
  }
}

function eligible(
  scope: TransferHistoryScope,
  m: TransferHistoryMovement
): boolean {
  const account = scope.accounts.find((a) => a.id === m.accountId)
  return (
    !!account &&
    account.accountType === "checking" &&
    account.currency === "CLP" &&
    m.origin === "email" &&
    m.direction === "debit" &&
    m.currency === "CLP" &&
    m.amount.currency === "CLP" &&
    m.amount.isPositive &&
    !!m.externalId &&
    m.status === "confirmed" &&
    !m.isInternal &&
    m.reconciliation == null &&
    !m.destinationBank &&
    !m.destinationHash &&
    !m.destinationLast4 &&
    !m.destinationRutHash &&
    !closedTransferDay(m.date, account.reconciledUntil) &&
    !closedTransferDay(m.date, m.bucketReconciledAt) &&
    (!m.bucketReconciledAt ||
      (m.bankReceivedAt ?? m.date) > m.bucketReconciledAt)
  )
}

function matchingDestination(
  scope: TransferHistoryScope,
  movement: TransferHistoryMovement,
  event: EmailEvent
) {
  if (
    event.externalId !== movement.externalId ||
    event.kind !== "expense" ||
    !["transferencia", "transferencia_fondos"].includes(event.source) ||
    !event.destination ||
    event.cashLeg ||
    event.paymentTarget ||
    event.amount.currency !== "CLP" ||
    event.amount.compare(movement.amount) !== 0 ||
    event.instrument?.kind === "credit_card"
  )
    return null
  const target = resolveEventTarget(event, scope.accounts, [])
  return target?.accountId === movement.accountId ? event.destination : null
}

export async function scanTransferHistory(
  deps: TransferHistoryDeps,
  userId: string
): Promise<void> {
  try {
    const registry = deps.registry ?? BANK_EMAIL_REGISTRY
    for (const scope of await deps.store.listScopes(userId)) {
      if (
        scope.userId !== userId ||
        scope.mailboxUserId !== userId ||
        scope.mailboxStatus !== "active" ||
        scope.linkStatus !== "active"
      )
        continue
      const bank = registry.find((b) => b.key === scope.bankProvider)
      if (!bank) continue
      const movements = (await deps.store.listMovements(userId, scope)).filter(
        (m) => eligible(scope, m)
      )
      // Solo los meses donde hay cargos existentes. El proveedor pagina dentro de cada ventana;
      // si alcanza su límite debe lanzar: una lectura parcial nunca confirma un destino.
      const windows = new Map<
        string,
        { since: Date; until: Date; movements: TransferHistoryMovement[] }
      >()
      for (const movement of movements) {
        const received = movement.bankReceivedAt ?? movement.date
        const since = new Date(
          Date.UTC(received.getUTCFullYear(), received.getUTCMonth(), 1)
        )
        // Sin recepción histórica solo conocemos el día chileno; su noche puede caer en UTC
        // el primer día del mes siguiente. La ventana sigue acotada a un mes y ese margen.
        const until = new Date(
          Date.UTC(
            received.getUTCFullYear(),
            received.getUTCMonth() + 1,
            movement.bankReceivedAt ? 1 : 2
          ) - 1
        )
        const key = since.toISOString()
        const window = windows.get(key) ?? { since, until, movements: [] }
        if (until > window.until) window.until = until
        window.movements.push(movement)
        windows.set(key, window)
      }
      for (const { since, until, movements: monthly } of windows.values()) {
        const events = new Map<string, EmailEvent[]>()
        for (const message of await deps.mail.listMessagesSince(
          scope.mailboxId,
          since,
          until,
          bank.senders
        )) {
          if (
            message.receivedAt < since ||
            message.receivedAt > until ||
            routeEmail(message, registry)?.key !== bank.key
          )
            continue
          const parsed = bank.parse(message)
          if (!parsed.ok) continue
          const list = events.get(parsed.event.externalId) ?? []
          list.push(parsed.event)
          events.set(parsed.event.externalId, list)
        }
        for (const movement of monthly) {
          const matches = events.get(movement.externalId!) ?? []
          const destinations = matches.map((event) =>
            matchingDestination(scope, movement, event)
          )
          const dest = destinations[0]
          if (
            !dest ||
            destinations.some(
              (d) =>
                !d ||
                d.bankKey !== dest.bankKey ||
                d.accountNumber !== dest.accountNumber ||
                d.rut !== dest.rut
            )
          )
            continue
          await deps.store.saveDestination(userId, scope, movement, dest)
        }
      }
    }
  } catch {
    // Sin cause, mensaje externo ni logs: proveedores y DB pueden incluir PII o credenciales.
    throw new TransferHistoryError()
  }
}
