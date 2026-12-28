import { withLock, LockBusyError } from "../../../shared/mutex.ts"
import {
  NotOwnerError,
  type AccountRepository,
  type BalanceBucketRepository,
} from "../../domain/finance/finance.domain.ts"
import {
  StatementReadError,
  type StatementReader,
} from "../../domain/finance/bank-reconciliation.domain.ts"
import {
  statementDocumentSchema,
  type StatementDocument,
} from "../../../../lib/schemas/bank-reconciliation.ts"

export const STATEMENT_MAX_BYTES = 10 * 1024 * 1024
const EXTENSIONS = ["pdf", "xls", "xlsx", "csv"]

export async function extraerCartola(
  deps: {
    accounts: Pick<AccountRepository, "findById">
    balanceBuckets: Pick<BalanceBucketRepository, "listByAccount">
    statementReader: StatementReader
  },
  userId: string,
  accountId: string,
  file: { name: string; type: string; data: Uint8Array },
  now: Date = new Date()
): Promise<StatementDocument> {
  const account = await deps.accounts.findById(accountId)
  if (!account || account.userId !== userId) throw new NotOwnerError()
  const extension = file.name.split(".").pop()?.toLowerCase() ?? ""
  if (!EXTENSIONS.includes(extension) || !file.data.byteLength)
    throw new StatementReadError("La cartola debe ser un PDF, XLS, XLSX o CSV")
  if (file.data.byteLength > STATEMENT_MAX_BYTES)
    throw new StatementReadError("La cartola no puede pasar de 10 MB")
  const buckets = (await deps.balanceBuckets.listByAccount(accountId)).map(
    (b) => ({ kind: b.kind, currency: b.currency })
  )
  let raw: unknown
  try {
    raw = await withLock(`statement:${userId}`, () =>
      deps.statementReader.read(file, {
        accountType: account.accountType,
        buckets,
      })
    )
  } catch (error) {
    if (error instanceof LockBusyError)
      throw new LockBusyError("Ya hay una cartola en lectura; espera a que termine")
    console.warn("extraerCartola:", (error as Error).message)
    throw new StatementReadError()
  }
  const parsed = statementDocumentSchema.safeParse(raw)
  if (!parsed.success) {
    console.warn("extraerCartola: salida inválida", parsed.error.issues.length)
    throw new StatementReadError()
  }
  const document = parsed.data
  return new Date(document.snapshotAt) > now
    ? { ...document, snapshotAt: now.toISOString() }
    : document
}
