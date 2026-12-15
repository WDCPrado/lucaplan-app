import type {
  OwnTransferAction,
  OwnTransferView,
} from "../../../../lib/own-transfer-schemas.ts"
import { BankConnectionError } from "../../domain/finance/finance.domain.ts"
import {
  checkRegistration,
  classifyTransfer,
  transferReview,
  type Directory,
  type TransferRow,
  type TransferTarget,
} from "../../domain/finance/transfer-review.ts"

export type TransferStore = {
  read(): Promise<{ directory: Directory; rows: TransferRow[] }>
  rutHash(rut: string): string
  numberHash(number: string): string
  saveRut(hash: string): Promise<void>
  register(target: TransferTarget): Promise<void>
  review(
    selected: { id: string; destinationId: string | null }[],
    apply: boolean
  ): Promise<void>
}
export type TransferDeps = {
  scan(userId: string): Promise<void>
  run<T>(
    userId: string,
    write: boolean,
    work: (store: TransferStore) => Promise<T>
  ): Promise<T>
}

function preview({
  directory,
  rows,
}: Awaited<ReturnType<TransferStore["read"]>>): OwnTransferView {
  const { suggestions, history, hasAmbiguous } = transferReview(directory, rows)
  return {
    hasRut: !!directory.ownerRutHash,
    hasAmbiguous,
    accounts: directory.accounts.map(({ id, name, bankKey, last4 }) => ({
      id,
      name,
      bankKey,
      last4,
    })),
    targets: directory.targets.map(({ bankKey, last4, accountId }) => ({
      bankKey,
      last4,
      accountId,
    })),
    suggestions: suggestions.map(({ id, destination }) => ({
      transactionId: id,
      bankKey: destination.bankKey,
      last4: destination.last4,
    })),
    history: history.map(({ id, source, date, amount, destination }) => ({
      id,
      source,
      date: date.toISOString().slice(0, 10),
      amount,
      bankKey: destination.bankKey,
      last4: destination.last4,
    })),
  }
}

export async function ownTransfers(
  deps: TransferDeps,
  userId: string,
  action?: OwnTransferAction
): Promise<OwnTransferView> {
  if (action?.action === "scan") await deps.scan(userId)
  return deps.run(userId, !!action, async (store) => {
    if (!action || action.action === "scan") return preview(await store.read())
    if (action.action === "rut") {
      await store.saveRut(store.rutHash(action.rut))
    } else {
      const { directory, rows } = await store.read()
      const { suggestions, history } = transferReview(directory, rows)
      if (action.action === "review") {
        const eligible = new Map(history.map((row) => [row.id, row]))
        if (
          action.transactionIds.some((id) => !eligible.has(id)) ||
          new Set(action.transactionIds).size !== action.transactionIds.length
        )
          throw new BankConnectionError(
            "La lista de traspasos cambió. Vuelve a revisarla."
          )
        const selected = action.transactionIds.map((id) => {
          const row = eligible.get(id)!
          return {
            id,
            destinationId: classifyTransfer(
              directory,
              row.accountId,
              row.destination
            ).accountId,
          }
        })
        await store.review(selected, action.decision === "apply")
      } else {
        const destination =
          action.action === "register"
            ? {
                bankKey: action.bankKey,
                numberHash: store.numberHash(action.accountNumber),
                last4: action.accountNumber.slice(-4),
              }
            : suggestions.find((s) => s.id === action.transactionId)
                ?.destination
        if (!destination)
          throw new BankConnectionError("La sugerencia ya no está disponible.")
        const target = {
          bankKey: destination.bankKey,
          numberHash: destination.numberHash,
          last4: destination.last4,
          accountId: action.accountId,
        }
        checkRegistration(directory, target)
        await store.register(target)
      }
    }
    return preview(await store.read())
  })
}
