import type { AccountType } from "./finance.domain.ts"
import type { CurrencyCode } from "./money.ts"

export type ManualAccountUpdate = {
  name: string
  color: string | null
  cardLast4: string | null
}

export type ManualAccountSnapshot = {
  account: {
    id: string
    name: string
    accountType: AccountType
    currency: CurrencyCode
    provider: string
    balance: number
    bankId: string
    bankName: string
    bankIsManual: boolean
  }
  otherAccountsInBank: number
  thirdPartyFunds: { id: string; party: string; purpose: string; outstanding: number }[]
  buckets: number
  cards: number
  transactions: {
    id: string
    status: string
    recurringTemplateId: string | null
    recurringAccountId: string | null
    installmentItemId: string | null
    installmentPlanId: string | null
    installmentPlanAccountId: string | null
    sourceOfPlanId: string | null
    sourceOfPlanAccountId: string | null
  }[]
  recurring: { id: string; label: string }[]
  plans: { id: string; description: string; kind: string }[]
  foreignTransactions: {
    id: string
    accountId: string
    accountName: string
    recurringTemplateId: string | null
    installmentItemId: string | null
    installmentPlanId: string | null
  }[]
}

export type CrossLink = {
  transactionId: string
  kind: "cuota" | "recurrente" | "compra_origen"
  targetId: string
  otherAccountId: string
  effect: string
}

export type AccountDeletionImpact = {
  account: ManualAccountSnapshot["account"]
  deletes: {
    transactions: number
    pendingTransactions: number
    buckets: number
    cards: number
    thirdPartyFunds: ManualAccountSnapshot["thirdPartyFunds"]
    recurring: { id: string; label: string }[]
    installmentPlans: { id: string; description: string; kind: string }[]
    bank: boolean
  }
  fromOtherAccounts: (CrossLink & { accountName: string })[]
  toOtherAccounts: CrossLink[]
  plansToReopen: string[]
}

export function accountDeletionImpact(
  s: ManualAccountSnapshot
): AccountDeletionImpact {
  const own = s.account.id
  const toOtherAccounts: CrossLink[] = []
  for (const t of s.transactions) {
    if (
      t.installmentItemId &&
      t.installmentPlanAccountId &&
      t.installmentPlanAccountId !== own
    )
      toOtherAccounts.push({
        transactionId: t.id,
        kind: "cuota",
        targetId: t.installmentPlanId ?? t.installmentItemId,
        otherAccountId: t.installmentPlanAccountId,
        effect: "La cuota de ese plan vuelve a quedar pendiente",
      })
    if (
      t.recurringTemplateId &&
      t.recurringAccountId &&
      t.recurringAccountId !== own
    )
      toOtherAccounts.push({
        transactionId: t.id,
        kind: "recurrente",
        targetId: t.recurringTemplateId,
        otherAccountId: t.recurringAccountId,
        effect: "Ese período de la recurrente vuelve a quedar sin cobro",
      })
    if (
      t.sourceOfPlanId &&
      t.sourceOfPlanAccountId &&
      t.sourceOfPlanAccountId !== own
    )
      toOtherAccounts.push({
        transactionId: t.id,
        kind: "compra_origen",
        targetId: t.sourceOfPlanId,
        otherAccountId: t.sourceOfPlanAccountId,
        effect: "El plan pierde su compra de origen; sus cuotas no cambian",
      })
  }
  const fromOtherAccounts = s.foreignTransactions.map((t) => {
    const base = {
      transactionId: t.id,
      otherAccountId: t.accountId,
      accountName: t.accountName,
    }
    if (t.installmentItemId)
      return {
        ...base,
        kind: "cuota" as const,
        targetId: t.installmentPlanId ?? t.installmentItemId,
        effect: "El pago queda como gasto normal, con su categoría actual",
      }
    return {
      ...base,
      kind: "recurrente" as const,
      targetId: t.recurringTemplateId ?? "",
      effect: "El cobro queda como movimiento normal, sin recurrente",
    }
  })
  return {
    account: s.account,
    deletes: {
      transactions: s.transactions.length,
      pendingTransactions: s.transactions.filter(
        (t) => t.status !== "confirmed"
      ).length,
      buckets: s.buckets,
      cards: s.cards,
      thirdPartyFunds: s.thirdPartyFunds,
      recurring: s.recurring,
      installmentPlans: s.plans,
      bank: s.account.bankIsManual && s.otherAccountsInBank === 0,
    },
    fromOtherAccounts,
    toOtherAccounts,
    plansToReopen: [
      ...new Set(
        toOtherAccounts.filter((l) => l.kind === "cuota").map((l) => l.targetId)
      ),
    ],
  }
}

export interface ManualAccountRepository {
  update(accountId: string, input: ManualAccountUpdate): Promise<void>
  snapshot(
    userId: string,
    accountId: string
  ): Promise<ManualAccountSnapshot | null>
  deleteChecked(
    userId: string,
    accountId: string,
    check: (snapshot: ManualAccountSnapshot | null) => AccountDeletionImpact
  ): Promise<AccountDeletionImpact>
}

export class InvalidManualAccountError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvalidManualAccountError"
  }
}

export class StaleAccountDeletionError extends Error {
  constructor(
    message = "La cuenta cambió o la confirmación venció desde la previsualización. Vuelve a previsualizar la eliminación y confirma con el nuevo token"
  ) {
    super(message)
    this.name = "StaleAccountDeletionError"
  }
}
