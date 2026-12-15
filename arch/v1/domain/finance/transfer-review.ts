import { todayKey } from "../../../shared/today.ts"
import { BankConnectionError } from "./finance.domain.ts"
import { resolveOwnTransfer } from "./own-transfer.ts"

export type Destination = {
  bankKey: string
  numberHash: string
  last4: string
  rutHash: string | null
}
export type TransferTarget = Omit<Destination, "rutHash"> & {
  accountId: string | null
}
export type TransferAccount = {
  id: string
  name: string
  bankKey: string
  last4: string | null
  numberHash: string | null
}
export type Directory = {
  accounts: TransferAccount[]
  targets: TransferTarget[]
  ownerRutHash: string | null
}

export function sameDestination(
  a: Pick<Destination, "bankKey" | "numberHash">,
  b: Pick<Destination, "bankKey" | "numberHash">
) {
  return a.bankKey === b.bankKey && a.numberHash === b.numberHash
}

// La referencia completa que confirmó el usuario al conectar el banco también
// identifica su cuenta. Una tarjeta o una terminación de cuatro cifras jamás basta.
export function transferDirectory(
  accounts: TransferAccount[],
  confirmed: TransferTarget[],
  ownerRutHash: string | null
): Directory {
  const targets = [...confirmed]
  for (const a of accounts) {
    if (!a.numberHash || !a.last4) continue
    const target = {
      bankKey: a.bankKey,
      numberHash: a.numberHash,
      last4: a.last4,
      accountId: a.id,
    }
    const prior = targets.findIndex(
      (t) =>
        sameDestination(t, target) && (!t.accountId || t.accountId === a.id)
    )
    if (prior === -1) targets.push(target)
    else targets[prior] = target
  }
  return { accounts, targets, ownerRutHash }
}

export function classifyTransfer(
  directory: Directory,
  sourceId: string,
  dest: Destination
) {
  const kind = resolveOwnTransfer(
    sourceId,
    dest,
    directory.targets,
    directory.ownerRutHash
  )
  const accountId =
    kind === "own"
      ? (directory.targets.find((t) => sameDestination(t, dest))?.accountId ??
        null)
      : null
  return { kind, accountId }
}

export function checkRegistration(
  directory: Directory,
  target: TransferTarget
) {
  const account = directory.accounts.find((a) => a.id === target.accountId)
  if (
    target.accountId !== null &&
    (!account ||
      account.bankKey !== target.bankKey ||
      (account.numberHash && account.numberHash !== target.numberHash))
  ) {
    throw new BankConnectionError(
      "La cuenta seleccionada no coincide con el destino."
    )
  }
  for (const t of directory.targets) {
    if (
      (sameDestination(t, target) &&
        t.accountId &&
        t.accountId !== target.accountId) ||
      (target.accountId &&
        t.accountId === target.accountId &&
        !sameDestination(t, target))
    ) {
      throw new BankConnectionError("El destino ya tiene una cuenta asociada.")
    }
  }
}

export function closedTransferDay(date: Date, cutoff: Date | null) {
  return !!cutoff && date.toISOString().slice(0, 10) <= todayKey(cutoff)
}

export type TransferRow = {
  id: string
  accountId: string
  source: string
  date: Date
  amount: number
  destination: Destination
  reconciledUntil: Date | null
  bucketCutoff?: Date | null
  skipped: boolean
  committed: boolean
}

export function transferReview(directory: Directory, rows: TransferRow[]) {
  const suggestions: TransferRow[] = []
  const history: TransferRow[] = []
  for (const row of rows) {
    if (
      row.skipped ||
      row.committed ||
      closedTransferDay(row.date, row.reconciledUntil) ||
      closedTransferDay(row.date, row.bucketCutoff ?? null)
    )
      continue
    const { kind } = classifyTransfer(directory, row.accountId, row.destination)
    if (
      kind === "suggest" &&
      !suggestions.some((s) => sameDestination(s.destination, row.destination))
    )
      suggestions.push(row)
    if (kind === "own") history.push(row)
  }
  // Si dos números se ven iguales enmascarados, solo se puede confirmar
  // ingresando el número completo en el formulario de registro.
  const candidates = [
    ...directory.targets,
    ...suggestions.map((s) => s.destination),
  ]
  const unique = suggestions.filter(
    ({ destination: d }) =>
      !candidates.some(
        (t) =>
          t.bankKey === d.bankKey &&
          t.last4 === d.last4 &&
          !sameDestination(t, d)
      )
  )
  return {
    suggestions: unique,
    history,
    hasAmbiguous: unique.length !== suggestions.length,
  }
}

// Los cortes de cartola cierran movimientos. Un saldo informado al conectar
// solo fija el inicio de la proyección y permite conservar el historial.
export function ownCreditEffect(
  date: Date,
  received: Date,
  cutoffs: (Date | null | undefined)[],
  snapshot: Date
): "skip" | "record" | "project" {
  const day = date.toISOString().slice(0, 10)
  if (cutoffs.some((c) => c && (received <= c || day < todayKey(c))))
    return "skip"
  return received <= snapshot || day < todayKey(snapshot) ? "record" : "project"
}
