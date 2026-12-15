// Conciliación bancaria: el estado que se concilia, el plan que sale de validarlo, el port que lo
// persiste y las reglas únicas que comparten la conciliación, el aviso por correo y la búsqueda.
// Sin IO ni Prisma: los adapters implementan `BankReconciliationStore`.

import { equivalentBankText } from "./bank-text.ts"
import type { CreditKind, InternalKind } from "./finance.domain.ts"
import { isFromBank, type RecurringTemplate } from "./recurring.domain.ts"

export type ReconciliationMovement = {
  id: string
  date: string
  description: string
  amount: number
  currency: string
  direction: string
  categoryId: string | null
  bucketId: string | null
  status: string
  isInternal: boolean
  bankReceivedAt: string | null
  recurringOnly?: boolean
  installmentItemId?: string | null
  installmentOnly?: boolean
  // Cuota que creó un plan `card`: la compra original ya consumió el cupo entero.
  cardInstallment?: boolean
  linked: boolean
  reimbursementAmount: number
  updatedAt: string
  // ponytail: opcionales para no romper fixtures; el adapter los llena siempre.
  origin?: string
  // El comprobante de salida no acredita que el destino haya amortizado su línea.
  inferredOwnCredit?: boolean
  creditKind?: CreditKind | null
  internalKind?: InternalKind | null
  incomeSourceId?: string | null // abono income vinculado a un ingreso programado
}
export type ReconciliationState = {
  accountType: string
  // Corte de la última conciliación aplicada a la cuenta; un corte anterior se rechaza.
  reconciledUntil?: string | null
  // Para proponer la categoría de un abono de ingreso: reglas aprendidas (texto normalizado con
  // `normalizeMovementText`) y la categoría de ingreso más usada por el usuario.
  learnedIncomeCategories?: { normalizedText: string; categoryId: string }[]
  topIncomeCategoryId?: string | null
  // Ingresos programados del usuario: la propuesta vincula un alta de ingreso al que le corresponde
  // y la aplicación fija el monto de ese mes al recibido (WDC-185).
  incomeSources?: ReconciliationIncomeSource[]
  recurringTemplates?: ReconciliationRecurringTemplate[]
  buckets: {
    id: string
    kind: string
    currency: string
    reconciledAt: string | null
  }[]
  movements: ReconciliationMovement[]
  categories: { id: string; type: string }[]
  loanPlans?: ReconciliationLoanPlan[]
  cardPlans?: ReconciliationCardPlan[]
}

/** Datos planos para el token, incluidos los períodos ocupados antes de cambiar de cuenta. */
export type ReconciliationRecurringTemplate = Omit<
  RecurringTemplate, "baseAmount" | "startDate" | "endDate"
> & {
  baseAmount: string
  startDate: string
  endDate: string | null
  transactions: { id: string; periodKey: string | null }[]
}

/** Ingreso programado en montos planos (el estado entra al hash del token como JSON). */
export type ReconciliationIncomeSource = {
  id: string
  name: string
  categoryId: string
  currency: string
  amount: number
  dayOfMonth: number
  startsOn: string
  endsOn: string | null
  amounts: { month: string; amount: number }[]
}

/** Cronograma e identidad leídos dentro de la misma transacción que los movimientos. */
export type ReconciliationLoanPlan = {
  id: string
  currency: string
  categoryId: string
  totalAmount: number
  installmentsCount: number
  updatedAt: string
  items: {
    id: string
    index: number
    amount: number
    dueDate: string
    transactionId: string | null
    paidOutsideApp: boolean
    updatedAt: string
  }[]
}

export type LoanCorrectionInput = {
  planId: string
  totalAmount: number
  evidence: string
  items: { itemId: string; amount: number }[]
}
export type ReconciliationLoanCorrection = {
  before: ReconciliationLoanPlan
  after: ReconciliationLoanPlan
  evidence: string
  outstandingBefore: number
  outstandingAfter: number
}

/** La compra conserva su importe; el total del plan incluye el financiamiento bancario. */
export type ReconciliationCardPlan = ReconciliationLoanPlan & {
  sourceTransactionId: string
}

export type CardCorrectionInput = {
  planId: string
  totalAmount: number
  evidence: string
  /** Cronograma completo; los importes de cuotas ya registradas o fuera de la app no cambian. */
  items: { itemId: string; amount: number }[]
}

export type ReconciliationCardCorrection = {
  before: ReconciliationCardPlan
  after: ReconciliationCardPlan
  evidence: string
  outstandingBefore: number
  outstandingAfter: number
}

/** Lo que el documento bancario fija para un movimiento (corrección o alta). */
type SettledFields = {
  date: string
  description: string
  amount: number
  currency: string
  categoryId: string | null
  evidence: string
  recurringTemplateId?: string
  periodKey?: string
}
export type ReconciliationCorrection = {
  before: ReconciliationMovement
  after: ReconciliationMovement &
    SettledFields & {
      transactionId: string
      settleRecurringCharge?: boolean
      correctedLoanPlanId?: string
    }
}
export type ReconciliationAddition = SettledFields & {
  direction: string
  isInternal: boolean
  bucketId: string
  creditKind?: CreditKind | null // obligatorio en credit no interno
  internalKind?: InternalKind | null // obligatorio con isInternal
  reversedCharge?: Pick<SettledFields, "date" | "description" | "amount" | "currency">
  reversalOfId?: string | null // cargo que anula un abono `reversal`; queda `reversed`
  incomeSourceId?: string | null // ingreso programado de un abono income
  distinctFrom?: { transactionId: string; evidence: string }[]
}
export type ReconciliationProjectedBucket = {
  id: string
  kind: string
  currency: string
  limit: number
  used: number
  available: number
}
// --- Cartola leída: tipo de cada fila (el documento y la propuesta se tipan desde lib/schemas) ---

/** Qué es cada fila de la cartola. `installment` no se da de alta: se salda con pagar_cuota. */
export const STATEMENT_ROW_KINDS = [
  "purchase",
  "fee",
  "income",
  "reimbursement",
  "reversal",
  "overdraft_draw",
  "overdraft_payment",
  "own_transfer",
  "transfer",
  "card_payment",
  "installment",
] as const
export type StatementRowKind = (typeof STATEMENT_ROW_KINDS)[number]

/** Una glosa genérica no identifica al dueño de la cuenta de origen. */
export function needsTransferReview(row: {
  kind: StatementRowKind
  direction: string
  description: string
}): boolean {
  if (row.direction !== "credit") return false
  if (row.kind === "transfer") return true
  if (!["own_transfer", "income", "reimbursement"].includes(row.kind)) return false
  const text = normalizeMerchant(row.description)
  if (row.kind === "own_transfer")
    return !/(?:CUENTAS?PROPIAS?|ENTREMISCUENTAS|TRASPASOPROPIO|TRASPASODESDECTA[0-9]+)/.test(text)
  return /^(?:ABONO)?(?:TRANSF(?:ERENCIA)?|TRASPASO|TEF)(?:RECIBID[AO]|ENTRANTE)?$/.test(text)
}

/** Cargo del correo sin par en la cartola: queda `reversed` (no se borra) con su evidencia. */
export type ReconciliationRetention = {
  before: ReconciliationMovement
  evidence: string
}

/** Lee una cartola (PDF, XLS, XLSX, CSV) y devuelve el documento crudo; el caso de uso lo valida. */
export interface StatementReader {
  read(
    file: { name: string; type: string; data: Uint8Array },
    // buckets: los cupos que tiene la cuenta (tipo y moneda), para que el lector no invente otros.
    context: { accountType: string; buckets: { kind: string; currency: string }[] }
  ): Promise<unknown>
}

/** La cartola subida no se pudo recibir o leer (formato, tamaño, lector caído o salida inválida). */
export class StatementReadError extends Error {
  constructor(message = "No se pudo leer la cartola") {
    super(message)
    this.name = "StatementReadError"
  }
}

/** El token de la previsualización ya no calza con la cuenta (cambió o venció el día) → 409: previsualizar de nuevo. */
export class StalePreviewError extends Error {
  constructor(
    message = "Los datos cambiaron desde la previsualización; repite el dry run"
  ) {
    super(message)
    this.name = "StalePreviewError"
  }
}

/** Lo que devuelve `planBankReconciliation`: puro, sin escribir nada. */
export type BankReconciliationPlan = {
  corrections: ReconciliationCorrection[]
  additions: ReconciliationAddition[]
  retentions: ReconciliationRetention[]
  loanCorrections: ReconciliationLoanCorrection[]
  cardCorrections: ReconciliationCardCorrection[]
  projectedBuckets: ReconciliationProjectedBucket[]
  replayedIds: string[]
  inferredCash?: Pick<ReconciliationMovement, "id" | "description" | "amount" | "currency" | "date" | "direction">[]
  snapshotAt: string
  source: string
}
/** Saldos guardados antes de aplicar: van en la previsualización y en el recibo para auditar. */
export type ReconciliationBucketSnapshot = ReconciliationProjectedBucket & {
  asOf: string | null
}

/** Operaciones dentro de una transacción Serializable con el lock del usuario tomado. */
export interface BankReconciliationTx {
  /** Recibo de una aplicación anterior con ese token, o null. `input` y `result` tal como se guardaron. */
  findReceipt(
    userId: string,
    token: string
  ): Promise<{ input: unknown; result: unknown } | null>
  /**
   * Estado de la cuenta del usuario, o null si no existe o es ajena. `version` es opaco (marcas de
   * actualización de cuenta y buckets) y solo entra al hash del token.
   */
  loadState(
    userId: string,
    accountId: string
  ): Promise<{
    state: ReconciliationState
    version: unknown
    beforeBuckets: ReconciliationBucketSnapshot[]
  } | null>
  /**
   * Escribe el plan completo (correcciones, altas, buckets, saldo de la cuenta) y el recibo con
   * `token`. `input` es el pedido completo y se guarda tal cual en el recibo (se compara con
   * `findReceipt` al reintentar); `source` y `snapshotAt` se leen del plan. Devuelve el resultado
   * guardado en el recibo, que es lo que responde la aplicación.
   */
  apply(
    userId: string,
    input: { accountId: string },
    plan: BankReconciliationPlan & {
      beforeBuckets: ReconciliationBucketSnapshot[]
    },
    token: string,
    now: Date
  ): Promise<unknown>
}

export interface BankReconciliationStore {
  /** Lock en memoria + advisory lock por usuario + transacción Serializable. Lanza LockBusyError si está tomado. */
  withUserLock<T>(
    userId: string,
    fn: (tx: BankReconciliationTx) => Promise<T>
  ): Promise<T>
}

/** La búsqueda anuncia la misma corrección de fecha y glosa que acepta el MCP. */
export function canCorrectMetadata(tx: {
  origin?: string | null
  externalId: string | null
  installmentItemId?: string | null
  recurringTemplateId?: string | null
}): boolean {
  return !isFromBank(tx) && tx.externalId === null && !tx.installmentItemId && !tx.recurringTemplateId
}

/**
 * Regla única: si el movimiento admite que la conciliación le corrija importe o moneda. La usan
 * `planBankReconciliation` y `canCorrectCurrency` de la búsqueda del plugin.
 */
export function canReconcileCorrection(
  movement: Pick<
    ReconciliationMovement,
    | "status"
    | "direction"
    | "isInternal"
    | "linked"
    | "recurringOnly"
    | "reimbursementAmount"
  >
): boolean {
  return (
    movement.status === "confirmed" &&
    !movement.isInternal &&
    !movement.reimbursementAmount &&
    (!movement.linked ||
      (!!movement.recurringOnly && movement.direction === "debit"))
  )
}

/** Nombre de comercio comparable: mayúsculas, solo letras y dígitos. */
export function normalizeMerchant(s: string): string {
  // NFD separa la tilde de su letra: «Í» → «I» + tilde, y se borra solo la tilde.
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
}

/** Lo mínimo de un movimiento (aviso, cartola o registrado) para decidir si es el mismo. Fecha YYYY-MM-DD. */
export type BankMovementKey = {
  date: string
  direction: string
  amount: number
  currency: string
  description: string
}

/**
 * Regla única de «este aviso/cartola es el mismo movimiento». Exige misma dirección y fechas a
 * ≤ `days` días; luego, según `match`:
 * - `"amount"`: mismo importe y moneda (cartola contra registrados).
 * - `"amountOrDescription"`: importe y moneda iguales, o mismo comercio normalizado (candidato a duplicado).
 * - `"amountAndDescription"`: ambos (enlace inequívoco de un aviso con un alta conciliada).
 */
export function isSameBankMovement(
  a: BankMovementKey,
  b: BankMovementKey,
  opts: {
    days: number
    match: "amount" | "amountOrDescription" | "amountAndDescription"
  }
): boolean {
  if (a.direction !== b.direction) return false
  if (Math.abs(Date.parse(a.date) - Date.parse(b.date)) > opts.days * 86400000)
    return false
  const amount = a.currency === b.currency && a.amount === b.amount
  if (opts.match === "amount") return amount
  const merchant = equivalentBankText(a.description, b.description)
  return opts.match === "amountOrDescription"
    ? amount || merchant
    : amount && merchant
}

export const STATEMENT_PAIR_DAYS = 5

type DuplicateCandidate = BankMovementKey &
  Partial<Pick<ReconciliationMovement, "status" | "origin" | "recurringOnly" | "internalKind" | "isInternal">>

/** Solo el compromiso generado se puede convertir en el cargo real de la cartola. */
export function isPendingRecurring(
  movement: Partial<Pick<ReconciliationMovement, "status" | "origin" | "recurringOnly">>
): boolean {
  return movement.status === "pending" && movement.origin === "system" && !!movement.recurringOnly
}

/** Tanto al proponer como al aplicar: un compromiso generado todavía no es un movimiento bancario. */
export function isReconciliationDuplicate(a: DuplicateCandidate, b: DuplicateCandidate): boolean {
  if (isPendingRecurring(b)) return false
  // El banco repite la misma glosa genérica en todos los giros de la línea.
  if (
    a.isInternal && b.isInternal &&
    a.internalKind === "overdraft_draw" && b.internalKind === "overdraft_draw" &&
    a.currency === b.currency && a.amount !== b.amount
  ) return false
  return isSameBankMovement(a, b, { days: STATEMENT_PAIR_DAYS, match: "amountOrDescription" })
}

/** Dos filas nuevas de la misma cartola pueden repetir comercio con importes distintos.
 * Entre monedas se conserva la cautela por una posible liquidación en pesos. */
export function isDuplicateAddition(a: BankMovementKey, b: BankMovementKey): boolean {
  if (a.currency === b.currency && a.amount !== b.amount) return false
  return isReconciliationDuplicate(a, b)
}

/** Qué hacer con un aviso por correo: ver `decideEmailNotice`. */
export type EmailNoticeDecision =
  | { kind: "keep" }
  | { kind: "link"; id: string }
  | { kind: "ambiguous" }
  | { kind: "create" }
  | { kind: "update" }

/**
 * Regla única del aviso por correo. `previous` es la fila con su mismo externalId (o null);
 * `nearby`, las altas conciliadas sin externalId de la misma cuenta y dirección dentro de la ventana de conciliación.
 * - fila previa conciliada → `keep`: la cartola prevalece sobre el aviso reprocesado.
 * - fila previa sin conciliar → `update`.
 * - sin fila previa: un solo candidato (importe o comercio) que coincide en importe Y comercio →
 *   `link` (se le pone el externalId); cualquier otro candidato → `ambiguous` (no se escribe);
 *   ninguno → `create`.
 */
export function decideEmailNotice(
  notice: BankMovementKey,
  previous: { reconciled: boolean } | null,
  nearby: (BankMovementKey & { id: string })[]
): EmailNoticeDecision {
  if (previous)
    return previous.reconciled ? { kind: "keep" } : { kind: "update" }
  const candidates = nearby.filter((c) =>
    isSameBankMovement(notice, c, { days: STATEMENT_PAIR_DAYS, match: "amountOrDescription" })
  )
  if (
    candidates.length === 1 &&
    isSameBankMovement(notice, candidates[0], {
      days: STATEMENT_PAIR_DAYS,
      match: "amountAndDescription",
    })
  )
    return { kind: "link", id: candidates[0].id }
  return candidates.length ? { kind: "ambiguous" } : { kind: "create" }
}
