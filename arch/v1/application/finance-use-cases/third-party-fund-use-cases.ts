import { createHash } from "node:crypto"
import { todayKey } from "../../../shared/today.ts"
import {
  NotOwnerError,
  type AccountRepository,
  type BalanceBucketRepository,
  type BankRepository,
} from "../../domain/finance/finance.domain.ts"
import { Money, type CurrencyCode } from "../../domain/finance/money.ts"
import {
  fundTotals,
  movementRejection,
  spendingRejection,
  withdrawalRejection,
  sameFund,
  THIRD_PARTY_ACCOUNT_TYPES,
  ThirdPartyFundError,
  ThirdPartyFundNotFoundError,
  voidRejection,
  type ThirdPartyChannel,
  type ThirdPartyEntry,
  type ThirdPartyFund,
  type ThirdPartyFundRepository,
  type ThirdPartyFundTx,
  type ThirdPartyMovement,
} from "../../domain/finance/third-party-fund.domain.ts"
import type { ClassifyThirdPartyInput, SpendThirdPartyInput } from "../../../../lib/schemas/third-party-fund.ts"
import { accountCash, accountCustody } from "./financial-position.ts"

type FundDeps = { thirdPartyFunds: ThirdPartyFundRepository }
type OverviewDeps = FundDeps & {
  accounts: AccountRepository
  banks: BankRepository
  balanceBuckets: BalanceBucketRepository
}

const fundDTO = (fund: ThirdPartyFund) => {
  const { received, returned, spent, outstanding, status } = fundTotals(fund)
  return {
    id: fund.id,
    accountId: fund.accountId,
    party: fund.party,
    purpose: fund.purpose,
    currency: fund.currency,
    received: received.toMajor(),
    returned: returned.toMajor(),
    spent: spent.toMajor(),
    outstanding: outstanding.toMajor(),
    status,
  }
}
export type ThirdPartyFundDTO = ReturnType<typeof fundDTO>

const entryDTO = (entry: ThirdPartyEntry) => ({
  id: entry.id,
  transactionId: entry.transactionId,
  kind: entry.kind,
  amount: entry.amount.toMajor(),
  date: entry.date,
  description: entry.description,
  evidence: entry.evidence,
  channel: entry.channel,
  pendingStatement: !entry.voidedAt && entry.origin === "receipt",
  registeredAt: entry.createdAt.toISOString(),
  voidedAt: entry.voidedAt?.toISOString() ?? null,
  voidReason: entry.voidReason,
})
export type ThirdPartyEntryDTO = ReturnType<typeof entryDTO>
export type ThirdPartyFundDetailDTO = ThirdPartyFundDTO & { entries: ThirdPartyEntryDTO[] }

const newestFirst = (a: ThirdPartyEntry, b: ThirdPartyEntry) =>
  b.date.localeCompare(a.date) || b.createdAt.getTime() - a.createdAt.getTime()

const detailDTO = (fund: ThirdPartyFund): ThirdPartyFundDetailDTO => ({
  ...fundDTO(fund),
  entries: [...fund.entries].sort(newestFirst).map(entryDTO),
})

export async function listThirdPartyFunds(deps: OverviewDeps, userId: string) {
  const funds = await deps.thirdPartyFunds.listByUser(userId)
  if (!funds.length) return { accounts: [] }
  const [accounts, banks, buckets] = await Promise.all([
    deps.accounts.listByUser(userId),
    deps.banks.listByUser(userId),
    deps.balanceBuckets.listByUser(userId),
  ])
  const byAccount = Map.groupBy(funds, (f) => f.accountId)
  return {
    accounts: accounts.flatMap((account) => {
      const own = byAccount.get(account.id)
      if (!own) return []
      const position = accountCustody(account, buckets, own)
      const { overdraftUsed } = accountCash(account, buckets)
      return [{
        accountId: account.id,
        name: account.name,
        bankName: banks.find((b) => b.id === account.bankId)?.name ?? "",
        currency: account.currency,
        disconnected: !!account.hidden,
        bankBalance: position.bankBalance.toMajor(),
        unreflected: position.unreflected.toMajor(),
        inBank: position.inBank.toMajor(),
        reserved: position.reserved.toMajor(),
        ownCash: position.ownCash.toMajor(),
        shortfall: position.shortfall.toMajor(),
        overdraftUsed: overdraftUsed.toMajor(),
        funds: own
          .map(fundDTO)
          .sort((a, b) => b.outstanding - a.outstanding || a.party.localeCompare(b.party, "es")),
      }]
    }),
  }
}
export type ThirdPartyOverviewDTO = Awaited<ReturnType<typeof listThirdPartyFunds>>
export type ThirdPartyAccountDTO = ThirdPartyOverviewDTO["accounts"][number]

export async function getThirdPartyFund(deps: FundDeps, userId: string, fundId: string) {
  const fund = (await deps.thirdPartyFunds.listByUser(userId)).find((f) => f.id === fundId)
  if (!fund) throw new ThirdPartyFundNotFoundError()
  return detailDTO(fund)
}

export async function getMovementThirdParty(deps: FundDeps, userId: string, transactionId: string) {
  const [movement, all] = await Promise.all([
    deps.thirdPartyFunds.findMovement(userId, transactionId),
    deps.thirdPartyFunds.listByUser(userId),
  ])
  if (!movement) throw new NotOwnerError()
  for (const fund of all) {
    const entry = fund.entries.find((e) => e.transactionId === transactionId && !e.voidedAt)
    if (entry) return { linked: { fund: fundDTO(fund), entry: entryDTO(entry) }, funds: [], blocked: null, spendable: 0 }
  }
  const funds = all.filter((f) => f.accountId === movement.accountId)
  const blocked = movementRejection(movement)
  if (movement.direction === "credit")
    return {
      linked: null,
      funds: funds.filter((f) => fundTotals(f).status !== "voided").map(fundDTO),
      blocked,
      spendable: 0,
    }
  const free = movement.amount.subtract(movement.reimbursed)
  const spendable = free.isPositive && !spendingRejection(movement, free) ? free.toMajor() : 0
  return {
    linked: null,
    funds: funds.filter((f) => fundTotals(f).outstanding.isPositive).map(fundDTO),
    blocked: blocked && !spendable ? blocked : null,
    returnable: !blocked,
    spendable,
  }
}
export type MovementThirdPartyDTO = Awaited<ReturnType<typeof getMovementThirdParty>>

const OTHER_ACCOUNT = "El fondo es de otra cuenta. Cada cuenta lleva sus propios fondos de terceros"

function exactAmount(value: number, currency: CurrencyCode): Money {
  const amount = Money.of(value, currency)
  if (!amount.isPositive || amount.toMajor() !== value)
    throw new ThirdPartyFundError("El monto va en pesos enteros o en dólares con hasta 2 decimales, y mayor que cero")
  return amount
}

async function targetFund(
  tx: ThirdPartyFundTx,
  userId: string,
  accountId: string,
  currency: CurrencyCode,
  target: { fundId?: string; party?: string; purpose?: string }
): Promise<ThirdPartyFund> {
  if (target.fundId) {
    const fund = await tx.findFund(userId, target.fundId)
    if (!fund) throw new ThirdPartyFundNotFoundError()
    if (fund.accountId !== accountId || fund.currency !== currency)
      throw new ThirdPartyFundError(OTHER_ACCOUNT)
    return fund
  }
  const { party, purpose } = target
  if (!party || !purpose) throw new ThirdPartyFundError("Indica el tercero y el propósito del fondo")
  const known = (await tx.listFunds(userId, accountId)).find((f) => sameFund(f, party, purpose))
  return known ?? tx.createFund({ userId, accountId, party, purpose, currency })
}

async function assertCustodyAccount(tx: ThirdPartyFundTx, userId: string, accountId: string) {
  const account = await tx.findAccount(userId, accountId)
  if (!account) throw new NotOwnerError()
  if (!account.active) throw new ThirdPartyFundError("La cuenta está desconectada")
  if (!THIRD_PARTY_ACCOUNT_TYPES.includes(account.accountType))
    throw new ThirdPartyFundError(
      "Los fondos de terceros van en una cuenta con saldo propio: corriente, ahorro o billetera. Un cupo o una línea no son dinero"
    )
  return account
}

async function attach(
  tx: ThirdPartyFundTx,
  userId: string,
  fund: ThirdPartyFund,
  movement: ThirdPartyMovement,
  evidence: string,
  channel: ThirdPartyChannel,
  spent?: Money
) {
  const kind = spent ? "spent" : movement.direction === "credit" ? "received" : "returned"
  const amount = spent ?? movement.amount
  const rejection = kind === "received" ? null : withdrawalRejection(fund, amount)
  if (rejection) throw new ThirdPartyFundError(rejection)
  const entry = await tx.addEntry({
    userId,
    fundId: fund.id,
    accountId: fund.accountId,
    transactionId: movement.id,
    kind,
    amount,
    date: movement.date,
    description: movement.description,
    evidence,
    channel,
    previous: spent ? null : {
      creditKind: movement.creditKind,
      categoryId: movement.categoryId,
      incomeSourceId: movement.incomeSourceId,
      reviewed: movement.reviewed,
    },
  })
  return { entryId: entry.id, created: true, fund: fundDTO({ ...fund, entries: [...fund.entries, entry] }) }
}

export function classifyThirdPartyMovement(
  deps: FundDeps,
  userId: string,
  input: ClassifyThirdPartyInput & { transactionId: string; expected?: "credit" | "debit" },
  channel: ThirdPartyChannel
) {
  return deps.thirdPartyFunds.transaction(async (tx) => {
    const movement = await tx.findMovement(userId, input.transactionId)
    if (!movement) throw new NotOwnerError()
    if (input.expected && movement.direction !== input.expected)
      throw new ThirdPartyFundError(
        input.expected === "credit"
          ? "Es un cargo. Para una devolución usa la operación de devolver"
          : "Es un abono. Para plata recibida usa la operación de clasificar"
      )
    const funds = await tx.listFunds(userId, movement.accountId)
    const linked = funds.find((f) => f.entries.some((e) => e.transactionId === movement.id && !e.voidedAt))
    if (linked) {
      const same = input.fundId
        ? linked.id === input.fundId
        : sameFund(linked, input.party ?? "", input.purpose ?? "")
      if (!same)
        throw new ThirdPartyFundError(
          `El movimiento ya está en el fondo de ${linked.party} (${linked.purpose}). Quítalo de ahí antes de moverlo`
        )
      const entry = linked.entries.find((e) => e.transactionId === movement.id && !e.voidedAt)!
      if (entry.kind === "spent")
        throw new ThirdPartyFundError("Ese gasto ya se pagó con este fondo. Quítalo antes de cambiarlo")
      return { entryId: entry.id, created: false, fund: fundDTO(linked) }
    }
    const rejection = movementRejection(movement)
    if (rejection) throw new ThirdPartyFundError(rejection)
    await assertCustodyAccount(tx, userId, movement.accountId)
    if (movement.direction === "debit" && !input.fundId)
      throw new ThirdPartyFundError("Elige el fondo que devuelve este cargo")
    const fund = await targetFund(tx, userId, movement.accountId, movement.amount.currency, input)
    return attach(tx, userId, fund, movement, input.evidence, channel)
  })
}

export function spendThirdPartyFund(
  deps: FundDeps,
  userId: string,
  input: SpendThirdPartyInput & { transactionId: string },
  channel: ThirdPartyChannel
) {
  return deps.thirdPartyFunds.transaction(async (tx) => {
    const movement = await tx.findMovement(userId, input.transactionId)
    if (!movement) throw new NotOwnerError()
    const amount = exactAmount(input.amount, movement.amount.currency)
    const fund = await tx.findFund(userId, input.fundId)
    if (!fund) throw new ThirdPartyFundNotFoundError()
    const linked = (await tx.listFunds(userId, movement.accountId))
      .flatMap((f) => f.entries)
      .find((e) => e.transactionId === movement.id && !e.voidedAt)
    if (linked) {
      if (linked.kind === "spent" && linked.fundId === fund.id && linked.amount.compare(amount) === 0)
        return { entryId: linked.id, created: false, fund: fundDTO(fund) }
      throw new ThirdPartyFundError("El movimiento ya está en un fondo de terceros. Quítalo antes de cambiarlo")
    }
    const rejection = spendingRejection(movement, amount)
    if (rejection) throw new ThirdPartyFundError(rejection)
    await assertCustodyAccount(tx, userId, movement.accountId)
    if (fund.accountId !== movement.accountId) throw new ThirdPartyFundError(OTHER_ACCOUNT)
    return attach(tx, userId, fund, movement, input.evidence, channel, amount)
  })
}

export type RegisterThirdPartyInput = {
  accountId: string
  date: string
  amount: number
  currency: CurrencyCode
  description: string
  evidence: string
  reference?: string
  fundId?: string
  party?: string
  purpose?: string
}

export function registerThirdPartyDeposit(
  deps: FundDeps,
  userId: string,
  input: RegisterThirdPartyInput,
  channel: ThirdPartyChannel,
  today = todayKey()
) {
  const amount = exactAmount(input.amount, input.currency)
  if (input.date > today) throw new ThirdPartyFundError("Indica la fecha en que llegó la plata, no una fecha futura")
  const reference = input.reference?.trim().toLowerCase()
    || JSON.stringify([input.date, input.amount, input.description.trim().toLowerCase()])
  const key = createHash("sha256").update(reference).digest("hex")
  return deps.thirdPartyFunds.transaction(async (tx) => {
    const account = await assertCustodyAccount(tx, userId, input.accountId)
    if (account.currency !== input.currency)
      throw new ThirdPartyFundError(`La cuenta está en ${account.currency}: registra el monto recibido en esa moneda`)
    const known = await tx.findReceipt(account.id, key)
    if (known) {
      const fund = known.entry && (await tx.findFund(userId, known.entry.fundId))
      const same =
        fund &&
        known.recordedDate === input.date &&
        known.entry!.amount.compare(amount) === 0 &&
        (input.fundId ? fund.id === input.fundId : sameFund(fund, input.party ?? "", input.purpose ?? ""))
      if (!same) throw new ThirdPartyFundError("Esa referencia ya está registrada con otros datos. Revisa el abono y no crees otro")
      return { entryId: known.entry!.id, transactionId: known.transactionId, created: false, fund: fundDTO(fund), balanceUpdated: false }
    }
    if (await tx.hasSimilarCredit(account.id, amount, input.date))
      throw new ThirdPartyFundError(
        "Ya hay un abono del mismo monto en una fecha cercana. Búscalo y clasifícalo en vez de registrar otro"
      )
    const fund = await targetFund(tx, userId, account.id, account.currency, input)
    const movement = await tx.createReceipt({
      userId,
      accountId: account.id,
      key,
      date: input.date,
      description: input.description,
      amount,
      evidence: input.evidence,
    })
    return {
      ...(await attach(tx, userId, fund, movement, input.evidence, channel)),
      transactionId: movement.id,
      balanceUpdated: false,
    }
  })
}

export function voidThirdPartyEntry(
  deps: FundDeps,
  userId: string,
  input: { entryId: string; reason: string }
) {
  return deps.thirdPartyFunds.transaction(async (tx) => {
    const fund = (await deps.thirdPartyFunds.listByUser(userId)).find((f) => f.entries.some((e) => e.id === input.entryId))
    const locked = fund && (await tx.findFund(userId, fund.id))
    const entry = locked?.entries.find((e) => e.id === input.entryId)
    if (!locked || !entry) throw new ThirdPartyFundNotFoundError("Ese registro no existe o no es tuyo")
    if (entry.voidedAt) return { entryId: entry.id, voided: false, fund: fundDTO(locked) }
    const rejection = voidRejection(locked, entry)
    if (rejection) throw new ThirdPartyFundError(rejection)
    await tx.voidEntry(userId, entry, input.reason)
    const entries = locked.entries.map((e) => (e.id === entry.id ? { ...e, voidedAt: new Date(), voidReason: input.reason } : e))
    return { entryId: entry.id, voided: true, fund: fundDTO({ ...locked, entries }) }
  })
}
