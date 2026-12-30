import { fundTotals } from "../../../domain/finance/third-party-fund.domain.ts"
import { listThirdPartyFunds } from "./third-party-fund.infrastructure.ts"
import { prisma } from "./client.ts"
import { Prisma } from "./generated/client.ts"
import type { AccountType } from "../../../domain/finance/finance.domain.ts"
import type { CurrencyCode } from "../../../domain/finance/money.ts"
import type {
  ManualAccountRepository,
  ManualAccountSnapshot,
} from "../../../domain/finance/manual-account.domain.ts"

type Db = Prisma.TransactionClient | typeof prisma

async function loadSnapshot(
  db: Db,
  userId: string,
  accountId: string
): Promise<ManualAccountSnapshot | null> {
  const account = await db.financialAccount.findFirst({
    where: { id: accountId, userId },
    select: {
      id: true,
      name: true,
      accountType: true,
      currency: true,
      provider: true,
      balance: true,
      bankId: true,
      bank: {
        select: {
          name: true,
          provider: true,
          connectionMethod: true,
          emailBankLink: { select: { id: true } },
        },
      },
      _count: { select: { buckets: true, cards: true } },
      recurring: { select: { id: true, label: true }, orderBy: { id: "asc" } },
      installments: {
        select: { id: true, description: true, kind: true },
        orderBy: { id: "asc" },
      },
    },
  })
  if (!account) return null
  const otherAccountsInBank = await db.financialAccount.count({
    where: { bankId: account.bankId, id: { not: accountId } },
  })
  const transactions = await db.transaction.findMany({
    where: { accountId, userId },
    orderBy: { id: "asc" },
    select: {
      id: true,
      status: true,
      recurringTemplateId: true,
      recurringTemplate: { select: { accountId: true } },
      installmentItemId: true,
      installmentItem: {
        select: { planId: true, plan: { select: { accountId: true } } },
      },
      installmentPlanAsSource: { select: { id: true, accountId: true } },
    },
  })
  const foreign = await db.transaction.findMany({
    where: {
      userId,
      accountId: { not: accountId },
      OR: [
        { recurringTemplate: { accountId } },
        { installmentItem: { plan: { accountId } } },
      ],
    },
    orderBy: { id: "asc" },
    select: {
      id: true,
      accountId: true,
      account: { select: { name: true } },
      recurringTemplateId: true,
      installmentItemId: true,
      installmentItem: { select: { planId: true } },
    },
  })
  const funds = await listThirdPartyFunds(db, { userId, accountId })
  return {
    thirdPartyFunds: funds.map((fund) => ({
      id: fund.id,
      party: fund.party,
      purpose: fund.purpose,
      outstanding: fundTotals(fund).outstanding.toMajor(),
    })),
    account: {
      id: account.id,
      name: account.name,
      accountType: account.accountType as AccountType,
      currency: account.currency as CurrencyCode,
      provider: account.provider,
      balance: Number(account.balance),
      bankId: account.bankId,
      bankName: account.bank.name,
      bankIsManual:
        account.bank.provider === "manual" &&
        !account.bank.connectionMethod &&
        !account.bank.emailBankLink,
    },
    otherAccountsInBank,
    buckets: account._count.buckets,
    cards: account._count.cards,
    transactions: transactions.map((t) => ({
      id: t.id,
      status: t.status,
      recurringTemplateId: t.recurringTemplateId,
      recurringAccountId: t.recurringTemplate?.accountId ?? null,
      installmentItemId: t.installmentItemId,
      installmentPlanId: t.installmentItem?.planId ?? null,
      installmentPlanAccountId: t.installmentItem?.plan.accountId ?? null,
      sourceOfPlanId: t.installmentPlanAsSource?.id ?? null,
      sourceOfPlanAccountId: t.installmentPlanAsSource?.accountId ?? null,
    })),
    recurring: account.recurring,
    plans: account.installments,
    foreignTransactions: foreign.map((t) => ({
      id: t.id,
      accountId: t.accountId,
      accountName: t.account.name,
      recurringTemplateId: t.recurringTemplateId,
      installmentItemId: t.installmentItemId,
      installmentPlanId: t.installmentItem?.planId ?? null,
    })),
  }
}

export const manualAccountRepository: ManualAccountRepository = {
  async update(accountId, input) {
    await prisma.financialAccount.update({
      where: { id: accountId },
      data: {
        name: input.name,
        color: input.color,
        cardLast4: input.cardLast4,
      },
    })
  },
  snapshot: (userId, accountId) => loadSnapshot(prisma, userId, accountId),
  async deleteChecked(userId, accountId, check) {
    return prisma.$transaction(
      async (db) => {
        const impact = check(await loadSnapshot(db, userId, accountId))
        if (impact.plansToReopen.length > 0)
          await db.installmentPlan.updateMany({
            where: { id: { in: impact.plansToReopen }, userId },
            data: { completedAt: null },
          })
        await db.financialAccount.delete({ where: { id: accountId } })
        if (impact.deletes.bank)
          await db.bank.delete({ where: { id: impact.account.bankId } })
        return impact
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    )
  },
}
