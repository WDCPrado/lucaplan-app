import {
  type Account,
  type AccountRepository,
  type Category,
  type CategoryRepository,
  type TransactionRepository,
  AccountNotFoundError,
  CategoryNotFoundError,
  NotOwnerError,
  categoryTypeForDirection,
} from "../../domain/finance/finance.domain.ts"
import {
  type MovementForMatch,
  type Periodicity,
  PERIODICITIES,
  type RecurringTemplate,
  type RecurringTemplateRepository,
  InvalidRecurringTemplateError,
  RecurringPeriodBankPaidError,
  RecurringPeriodNotManualError,
  RecurringTemplateEndedError,
  RecurringTemplateNotFoundError,
  assertRecurringDirection,
  assertRecurringSource,
  canPayPeriod,
  executionDateFor,
  hasEnded,
  isPossibleRecurringPayment,
  isValidTolerance,
  paymentCandidateRejection,
  periodIsWithinValidity,
  periodKeyFor,
  periodsAround,
  rankTemplatesFor,
  recognizesLinkedCharge,
  requiresDayOfMonth,
} from "../../domain/finance/recurring.domain.ts"
import { Money } from "../../domain/finance/money.ts"
import { todayKey } from "../../../shared/today.ts"

const civilToday = (now: Date) => new Date(`${todayKey(now)}T00:00:00.000Z`)

type RecurringDeps = {
  recurring: RecurringTemplateRepository
  accounts: AccountRepository
  categories: CategoryRepository
}

export type RecurringInput = {
  accountId: string
  categoryId: string
  label: string
  direction: "debit" | "credit"
  baseAmount: number
  tolerancePct: number
  periodicity: Periodicity
  dayOfMonth: number | null
  startDate: Date
  endDate: Date | null
  url?: string | null
}

async function validateInput(
  deps: RecurringDeps,
  userId: string,
  input: RecurringInput,
  existing?: RecurringTemplate
): Promise<{ account: Account; category: Category; money: Money }> {
  assertRecurringDirection(input.direction, existing?.direction)
  if (!PERIODICITIES.includes(input.periodicity))
    throw new InvalidRecurringTemplateError("Elige una frecuencia mensual, quincenal o anual")
  const account = await deps.accounts.findById(input.accountId)
  if (!account) throw new AccountNotFoundError(input.accountId)
  if (account.userId !== userId) throw new NotOwnerError()

  const category = await deps.categories.findById(input.categoryId)
  if (!category) throw new CategoryNotFoundError(input.categoryId)
  if (category.userId !== userId) throw new NotOwnerError()
  if (category.type !== categoryTypeForDirection(input.direction))
    throw new InvalidRecurringTemplateError(
      "La categoría debe ser del mismo lado que el movimiento"
    )

  if (!input.label.trim())
    throw new InvalidRecurringTemplateError("La recurrente necesita un nombre")
  if (!Number.isFinite(input.baseAmount) || input.baseAmount <= 0)
    throw new InvalidRecurringTemplateError(
      "El monto base debe ser mayor que 0"
    )
  if (!isValidTolerance(input.tolerancePct))
    throw new InvalidRecurringTemplateError(
      "La tolerancia debe estar entre 0 y 100"
    )
  if (
    requiresDayOfMonth(input.periodicity) &&
    (input.dayOfMonth === null ||
      !Number.isInteger(input.dayOfMonth) ||
      input.dayOfMonth < 1 ||
      input.dayOfMonth > 31)
  )
    throw new InvalidRecurringTemplateError("El día debe estar entre 1 y 31")
  if (input.endDate && input.endDate < input.startDate)
    throw new InvalidRecurringTemplateError(
      "La fecha de término no puede ser anterior al inicio"
    )

  return {
    account,
    category,
    money: Money.of(input.baseAmount, account.currency),
  }
}

export async function listRecurringTemplates(
  deps: { recurring: RecurringTemplateRepository },
  userId: string
): Promise<RecurringTemplate[]> {
  return deps.recurring.listByUser(userId)
}

export async function createRecurringTemplate(
  deps: RecurringDeps & { transactions: TransactionRepository },
  userId: string,
  input: RecurringInput & { sourceTransactionId?: string | null }
): Promise<RecurringTemplate> {
  const { money } = await validateInput(deps, userId, input)

  if (!input.sourceTransactionId)
    throw new InvalidRecurringTemplateError(
      "Una recurrente solo se crea desde un movimiento existente"
    )
  const source = await deps.transactions.findById(input.sourceTransactionId)
  if (!source || source.userId !== userId)
    throw new InvalidRecurringTemplateError(
      "El movimiento de origen no existe o no es tuyo"
    )
  assertRecurringSource(source, input.accountId, money.currency)

  return deps.recurring.create({
    userId,
    accountId: input.accountId,
    categoryId: input.categoryId,
    label: input.label.trim(),
    description: source.description,
    direction: input.direction,
    baseAmount: money,
    tolerancePct: input.tolerancePct,
    periodicity: input.periodicity,
    dayOfMonth: input.dayOfMonth,
    startDate: input.startDate,
    endDate: input.endDate,
    url: input.url ?? null,
  }, { id: source.id, periodKey: periodKeyFor(input, source.date) })
}

export async function createPlannedRecurringTemplate(
  deps: RecurringDeps,
  userId: string,
  input: RecurringInput
): Promise<RecurringTemplate> {
  const { money } = await validateInput(deps, userId, input)
  return deps.recurring.create({
    userId,
    accountId: input.accountId,
    categoryId: input.categoryId,
    label: input.label.trim(),
    description: "",
    direction: input.direction,
    baseAmount: money,
    tolerancePct: input.tolerancePct,
    periodicity: input.periodicity,
    dayOfMonth: input.dayOfMonth,
    startDate: input.startDate,
    endDate: input.endDate,
    url: input.url ?? null,
  })
}

export async function updateRecurringTemplate(
  deps: RecurringDeps,
  userId: string,
  input: RecurringInput & { id: string; isActive: boolean }
): Promise<RecurringTemplate> {
  const existing = await deps.recurring.findById(input.id)
  if (!existing) throw new RecurringTemplateNotFoundError(input.id)
  if (existing.userId !== userId) throw new NotOwnerError()
  const { money } = await validateInput(deps, userId, input, existing)
  const updated = await deps.recurring.update({
    id: input.id,
    accountId: input.accountId,
    categoryId: input.categoryId,
    label: input.label.trim(),
    direction: input.direction,
    baseAmount: money,
    tolerancePct: input.tolerancePct,
    periodicity: input.periodicity,
    dayOfMonth: input.dayOfMonth,
    startDate: input.startDate,
    endDate: input.endDate,
    isActive: input.isActive,
    url: input.url === undefined ? existing.url : input.url,
  })
  await deps.recurring.dropCommittedOutsideValidity(updated)
  return updated
}

export async function setRecurringActive(
  deps: { recurring: RecurringTemplateRepository },
  userId: string,
  input: { id: string; isActive: boolean },
  today = new Date()
): Promise<RecurringTemplate> {
  const existing = await deps.recurring.findById(input.id)
  if (!existing) throw new RecurringTemplateNotFoundError(input.id)
  if (existing.userId !== userId) throw new NotOwnerError()
  if (input.isActive && hasEnded(existing, civilToday(today)))
    throw new RecurringTemplateEndedError()
  return deps.recurring.update({ ...existing, isActive: input.isActive })
}

export async function deleteRecurringTemplate(
  deps: { recurring: RecurringTemplateRepository },
  userId: string,
  id: string
): Promise<{ ok: true }> {
  const existing = await deps.recurring.findById(id)
  if (!existing) throw new RecurringTemplateNotFoundError(id)
  if (existing.userId !== userId) throw new NotOwnerError()
  await deps.recurring.delete(id)
  return { ok: true }
}


export async function materializePeriod(
  deps: { recurring: RecurringTemplateRepository },
  template: RecurringTemplate,
  date: Date
): Promise<{ transactionId: string | null; created: boolean }> {
  const periodKey = periodKeyFor(template, date)
  const executionDate = executionDateFor(template, periodKey)
  if (!periodIsWithinValidity(template, executionDate))
    return { transactionId: null, created: false }
  return deps.recurring.materializePeriod(template, periodKey, executionDate)
}

export async function setRecurringPeriodPaid(
  deps: { recurring: RecurringTemplateRepository },
  userId: string,
  input: { id: string; paid: boolean },
  now = new Date()
): Promise<{ ok: true }> {
  const today = civilToday(now)
  const template = await chargeableTemplate(deps, userId, input.id, today)

  if (input.paid) {
    const periodKey = await openCurrentPeriod(deps, template, today)
    await deps.recurring.setPeriodPaid(template.id, periodKey, true)
    return { ok: true }
  }

  const periodKey = periodKeyFor(template, today)

  const periodTx = await deps.recurring.findPeriodTransaction(
    template.id,
    periodKey
  )
  if (periodTx && periodTx.status === "confirmed" && !periodTx.isManual)
    throw new RecurringPeriodNotManualError()
  await deps.recurring.setPeriodPaid(template.id, periodKey, false)
  return { ok: true }
}

export async function payRecurringPeriodWith(
  deps: {
    recurring: RecurringTemplateRepository
    transactions: TransactionRepository
  },
  userId: string,
  input: { id: string; transactionId: string; confirmDifferentDescription?: boolean },
  now = new Date()
): Promise<{ ok: true }> {
  const today = civilToday(now)
  const template = await chargeableTemplate(deps, userId, input.id, today)
  const confirmDifferentDescription = input.confirmDifferentDescription === true
  const assertCandidate = async (current: RecurringTemplate) => {
    const currentPeriod = periodKeyFor(current, today)
    const tx = await deps.transactions.findById(input.transactionId)
    if (!tx || tx.userId !== userId) throw new NotOwnerError()
    if (confirmDifferentDescription) {
      if (!isPossibleRecurringPayment(tx, current, currentPeriod, today))
        throw new InvalidRecurringTemplateError(
          "Este movimiento no cumple las condiciones para confirmar un pago con otra glosa"
        )
      return tx
    }
    const rejection = paymentCandidateRejection(tx, current, currentPeriod)
    if (rejection) throw new InvalidRecurringTemplateError(rejection)
    return tx
  }
  const tx = await assertCandidate(template)

  const periodKey = confirmDifferentDescription
    ? periodKeyFor(template, today)
    : await openCurrentPeriod(deps, template, today)
  const periodTx = await deps.recurring.findPeriodTransaction(
    template.id,
    periodKey
  )
  if (
    periodTx?.status === "confirmed" &&
    !periodTx.isManual &&
    recognizesLinkedCharge(periodTx, template)
  )
    throw new RecurringPeriodBankPaidError()
  if (
    !(await deps.recurring.attachImportedMovement(
      tx.id, template, periodKey, confirmDifferentDescription ? { movement: tx, today } : undefined
    ))
  ) {
    await assertCandidate(await chargeableTemplate(deps, userId, input.id, today))
    if (periodTx?.status === "confirmed" && periodTx.isManual)
      throw new InvalidRecurringTemplateError(
        "No se pudo reemplazar el pago manual. Revisa si tiene un reembolso o un fondo de terceros vinculado, o si cambió el período."
      )
    throw new RecurringPeriodBankPaidError()
  }
  return { ok: true }
}

async function chargeableTemplate(
  deps: { recurring: RecurringTemplateRepository },
  userId: string,
  id: string,
  today: Date
): Promise<RecurringTemplate> {
  const template = await deps.recurring.findById(id)
  if (!template) throw new RecurringTemplateNotFoundError(id)
  if (template.userId !== userId) throw new NotOwnerError()
  if (!template.isActive)
    throw new InvalidRecurringTemplateError(
      "La recurrente está pausada: reanúdala antes de marcar su cobro"
    )
  if (hasEnded(template, today))
    throw new InvalidRecurringTemplateError(
      "La recurrente ya terminó: corre su fecha de fin para volver a cobrarla"
    )
  return template
}

async function openCurrentPeriod(
  deps: { recurring: RecurringTemplateRepository },
  template: RecurringTemplate,
  today: Date
): Promise<string> {
  const { transactionId } = await materializePeriod(deps, template, today)
  if (!transactionId)
    throw new InvalidRecurringTemplateError(
      "El período en curso queda fuera de la vigencia de la recurrente"
    )
  return periodKeyFor(template, today)
}

async function periodToPay(
  deps: { recurring: RecurringTemplateRepository },
  template: RecurringTemplate,
  date: Date
): Promise<string | null> {
  const open = await deps.recurring.listOpenPeriods(template.id)
  const isOpen = (key: string) => open.some((o) => o.periodKey === key)
  const available = async (key: string) => {
    const tx = await deps.recurring.findPeriodTransaction(template.id, key)
    return !tx || !recognizesLinkedCharge(tx, template)
  }
  const nearby = periodsAround(template, date).map((p) => p.periodKey)
  for (const key of nearby) {
    if (isOpen(key) || (await available(key))) return key
  }
  const overdue = open
    .filter(({ periodKey, isManual }) => !isManual && canPayPeriod(template, periodKey, date))
    .map(({ periodKey }) => ({ periodKey, due: executionDateFor(template, periodKey) }))
    .sort((a, b) => a.due.getTime() - b.due.getTime())
  if (overdue[0]) return overdue[0].periodKey
  const key = periodKeyFor(template, date)
  const manual = open.some((o) => o.periodKey === key && o.isManual)
  if (manual || nearby.includes(key) || !canPayPeriod(template, key, date)) return null
  return (await available(key)) ? key : null
}

export async function confirmFromMovement(
  deps: { recurring: RecurringTemplateRepository },
  templates: RecurringTemplate[],
  movement: MovementForMatch & { id: string; date: Date }
): Promise<RecurringTemplate | null> {
  const vigentes = templates.filter((t) => !hasEnded(t, movement.date))
  for (const template of rankTemplatesFor(movement, vigentes)) {
    const periodKey = await periodToPay(deps, template, movement.date)
    if (!periodKey) continue
    const attached = await deps.recurring.attachImportedMovement(
      movement.id,
      template,
      periodKey
    )
    if (attached) return template
  }
  return null
}

export async function confirmFromMovements(
  deps: { recurring: RecurringTemplateRepository },
  templates: RecurringTemplate[],
  movements: (MovementForMatch & { id: string; date: Date })[]
): Promise<Map<string, RecurringTemplate>> {
  const claimed = new Map<string, RecurringTemplate>()
  for (const movement of movements) {
    const template = await confirmFromMovement(deps, templates, movement)
    if (template) claimed.set(movement.id, template)
  }
  return claimed
}

export async function materializeUserPeriods(
  deps: { recurring: RecurringTemplateRepository },
  userId: string,
  year: number,
  month: number,
  now = new Date()
): Promise<number> {
  const today = civilToday(now)
  const current = today.getUTCFullYear() * 12 + today.getUTCMonth()
  const asked = year * 12 + (month - 1)
  if (asked < current) return 0

  const reference = asked === current ? today : new Date(Date.UTC(year, month - 1, 1))

  const templates = await deps.recurring.listActiveByUser(userId)
  let materialized = 0
  for (const template of templates) {
    const { created } = await materializePeriod(deps, template, reference)
    if (created) materialized++
  }
  return materialized
}
