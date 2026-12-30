import { assertNoThirdPartyEntry } from "./third-party-fund.infrastructure.ts"
import { prisma } from "./client.ts"
import { Prisma } from "./generated/client.ts"
import type { PeriodRange } from "../../../../shared/billing-cycle.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import {
  amountDigits,
  amountPrefixRanges,
} from "../../../domain/finance/amount-search.ts"
import type {
  Account,
  AccountRepository,
  AccountType,
  BalanceBucket,
  BalanceBucketRepository,
  Bank,
  BankRepository,
  BucketKind,
  Category,
  CategoryLimit,
  CategoryRepository,
  CategoryType,
  CreditKind,
  Direction,
  InternalKind,
  MonthlyBudget,
  MonthlyBudgetRepository,
  MovementStatus,
  Provider,
  Transaction,
  TransactionOrigin,
  TransactionRepository,
  TransactionSearchFilters,
  UpdateTransaction,
} from "../../../domain/finance/finance.domain.ts"
import { BANK_ORIGINS, cashDelta, InvalidMonthlyBudgetError } from "../../../domain/finance/finance.domain.ts"
import { reimbursementTransaction } from "./reimbursement.infrastructure.ts"

const BUDGET_CURRENCY: CurrencyCode = "CLP"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toAccount(row: any): Account {
  const currency = row.currency as CurrencyCode
  return {
    id: row.id,
    userId: row.userId,
    bankId: row.bankId,
    name: row.name,
    accountType: row.accountType as AccountType,
    currency,
    balance: Money.of(row.balance.toString(), currency),
    color: row.color ?? null,
    cardLast4: row.cardLast4 ?? null,
    provider: (row.provider ?? "manual") as Provider,
    externalId: row.externalId ?? null,
    reconciledUntil: row.reconciledUntil ?? null,
    hidden: row.bank?.isActive === false && row.provider !== "manual",
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toCategory(row: any): Category {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    type: (row.type ?? "expense") as CategoryType,
    icon: row.icon ?? null,
    color: row.color ?? null,
    description: row.description ?? null,
    paceEnabled: row.paceEnabled ?? true,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toLimit(row: any): CategoryLimit {
  return {
    id: row.id,
    categoryId: row.categoryId,
    year: row.year,
    month: row.month,
    limit: Money.of(row.limitAmount.toString(), BUDGET_CURRENCY),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toTransaction(row: any): Transaction {
  const currency = row.currency as CurrencyCode
  return {
    id: row.id,
    userId: row.userId,
    accountId: row.accountId,
    categoryId: row.categoryId ?? null,
    date: row.transactionDate,
    description: row.description,
    amount: Money.of(row.amount.toString(), currency),
    direction: row.direction as Direction,
    status: (row.status ?? "confirmed") as MovementStatus,
    recurringTemplateId: row.recurringTemplateId ?? null,
    periodKey: row.periodKey ?? null,
    installmentItemId: row.installmentItemId ?? null,
    isInternal: row.isInternal ?? false,
    externalId: row.externalId ?? null,
    origin: row.origin as TransactionOrigin,
    creditKind: (row.creditKind ?? null) as CreditKind | null,
    internalKind: (row.internalKind ?? null) as InternalKind | null,
    reversalOfId: row.reversalOfId ?? null,
    incomeSourceId: row.incomeSourceId ?? null,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toBank = (r: any): Bank => ({
  id: r.id,
  userId: r.userId,
  name: r.name,
  isActive: r.isActive,
  provider: (r.provider ?? "manual") as Provider,
  connectionMethod: r.connectionMethod ?? null,
  lastSyncedAt: r.lastSyncedAt ?? null,
})

export const bankRepository: BankRepository = {
  async listByUser(userId) {
    return (await prisma.bank.findMany({ where: { userId } })).map(toBank)
  },
  async create(input) {
    return toBank(
      await prisma.bank.create({
        data: { userId: input.userId, name: input.name },
      })
    )
  },
  async findById(id) {
    const row = await prisma.bank.findUnique({ where: { id } })
    return row ? toBank(row) : null
  },
  async delete(bankId) {
    await prisma.bank.delete({ where: { id: bankId } })
  },
}

export const accountRepository: AccountRepository = {
  async listByUser(userId) {
    const rows = await prisma.financialAccount.findMany({
      where: { userId },
      include: { bank: { select: { isActive: true } } },
    })
    return rows.map(toAccount)
  },
  async findById(id) {
    const row = await prisma.financialAccount.findUnique({ where: { id } })
    return row ? toAccount(row) : null
  },
  async create(input) {
    const row = await prisma.financialAccount.create({
      data: {
        userId: input.userId,
        bankId: input.bankId,
        name: input.name,
        accountType: input.accountType,
        currency: input.currency,
        balance: input.balance.toDecimalString(),
        color: input.color,
        cardLast4: input.cardLast4,
      },
    })
    return toAccount(row)
  },
  async listByBank(bankId) {
    return (await prisma.financialAccount.findMany({ where: { bankId } })).map(
      toAccount
    )
  },
  async setBalance(accountId, balance) {
    await prisma.financialAccount.update({
      where: { id: accountId },
      data: { balance: balance.toDecimalString() },
    })
  },
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toBucket(row: any): BalanceBucket {
  const currency = row.currency as CurrencyCode
  return {
    id: row.id,
    userId: row.userId,
    accountId: row.accountId,
    cardId: row.cardId ?? null,
    kind: row.kind as BucketKind,
    currency,
    limitAmount: Money.of(row.limitAmount.toString(), currency),
    used: Money.of(row.used.toString(), currency),
    available: Money.of(row.available.toString(), currency),
    asOf: row.asOf ?? null,
  }
}

export const balanceBucketRepository: BalanceBucketRepository = {
  async listByUser(userId) {
    return (await prisma.balanceBucket.findMany({ where: { userId } })).map(
      toBucket
    )
  },
  async listByAccount(accountId) {
    return (await prisma.balanceBucket.findMany({ where: { accountId } })).map(
      toBucket
    )
  },
  async updateAmounts(bucketId, amounts) {
    await prisma.balanceBucket.update({
      where: { id: bucketId },
      data: {
        limitAmount: amounts.limitAmount.toDecimalString(),
        used: amounts.used.toDecimalString(),
        available: amounts.available.toDecimalString(),
        asOf: amounts.asOf,
      },
    })
  },
}

export const categoryRepository: CategoryRepository = {
  async listByUser(userId) {
    return (
      await prisma.category.findMany({
        where: { userId, isActive: true },
        orderBy: { createdAt: "asc" },
      })
    ).map(toCategory)
  },
  async findById(id) {
    const row = await prisma.category.findUnique({ where: { id } })
    return row ? toCategory(row) : null
  },
  async upsert(input) {
    const data = {
      userId: input.userId,
      name: input.name,
      type: input.type,
      icon: input.icon,
      color: input.color,
      description: input.description,
      ...(input.paceEnabled === undefined
        ? {}
        : { paceEnabled: input.paceEnabled }),
    }
    const row = input.id
      ? await prisma.category.update({ where: { id: input.id }, data })
      : await prisma.category.create({ data })
    return toCategory(row)
  },
  async createMany(inputs) {
    await prisma.category.createMany({
      data: inputs.map((i) => ({
        userId: i.userId,
        name: i.name,
        type: i.type,
        icon: i.icon,
        color: i.color,
        description: i.description,
      })),
      skipDuplicates: true,
    })
  },
  async delete(categoryId) {
    if (await prisma.reimbursementBudgetEffect.count({ where: { categoryId } }))
      throw new InvalidMonthlyBudgetError("La categoría tiene reembolsos presupuestados; revisa esos vínculos antes de eliminarla")
    await prisma.category.delete({ where: { id: categoryId } })
  },
  async listLimitsByUser(userId, mode) {
    return (await prisma.categoryLimit.findMany({ where: { category: { userId }, mode } })).map(toLimit)
  },
  async setLimit(input) {
    return reimbursementTransaction(async db => {
      const base = input.limit
      const row = await db.categoryLimit.upsert({
        where: {
          categoryId_mode_year_month: {
            categoryId: input.categoryId,
            mode: input.mode,
            year: input.year,
            month: input.month,
          },
        },
        create: {
          categoryId: input.categoryId,
          mode: input.mode,
          year: input.year,
          month: input.month,
          limitAmount: base.toDecimalString(),
        },
        update: { limitAmount: base.toDecimalString() },
      })
      return { ...toLimit(row), limit: input.limit }
    })
  },
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toMonthlyBudget(row: any): MonthlyBudget {
  return {
    id: row.id,
    userId: row.userId,
    year: row.year,
    month: row.month,
    globalLimit: Money.of(row.globalLimit.toString(), BUDGET_CURRENCY),
    followsIncome: row.followsIncome,
  }
}

export const monthlyBudgetRepository: MonthlyBudgetRepository = {
  async listByUser(userId, mode) {
    return (await prisma.monthlyBudget.findMany({ where: { userId, mode } })).map(
      toMonthlyBudget
    )
  },
  async set(input) {
    const row = await prisma.monthlyBudget.upsert({
      where: {
        userId_mode_year_month: {
          userId: input.userId,
          mode: input.mode,
          year: input.year,
          month: input.month,
        },
      },
      create: {
        userId: input.userId,
        mode: input.mode,
        year: input.year,
        month: input.month,
        globalLimit: input.globalLimit.toDecimalString(),
        followsIncome: input.followsIncome ?? false,
      },
      update: {
        globalLimit: input.globalLimit.toDecimalString(),
        followsIncome: input.followsIncome ?? false,
      },
    })
    return toMonthlyBudget(row)
  },
  async setFollowingIncome(input) {
    const key = { userId: input.userId, mode: input.mode, year: input.year, month: input.month }
    const globalLimit = input.globalLimit.toDecimalString()
    const { count } = await prisma.monthlyBudget.updateMany({
      where: { ...key, followsIncome: true },
      data: { globalLimit },
    })
    if (count > 0) return true
    const created = await prisma.monthlyBudget.createMany({
      data: [{ ...key, globalLimit, followsIncome: true }],
      skipDuplicates: true,
    })
    return created.count > 0
  },
}

export const transactionRepository: TransactionRepository = {
  async listByUserPeriod(userId, range) {
    const rows = await prisma.transaction.findMany({
      where: { userId, ...periodWhere(range) },
      orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
    })
    return rows.map(toTransaction)
  },
  async listByCategoryPeriod(userId, categoryId, range) {
    const rows = await prisma.transaction.findMany({
      where: { userId, categoryId, ...periodWhere(range) },
      orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
    })
    return rows.map(toTransaction)
  },
  async searchByUser(userId, f) {
    const rows = await prisma.transaction.findMany({
      where: searchWhere(userId, f),
      orderBy: [
        { transactionDate: "desc" },
        { createdAt: "desc" },
        { id: "desc" },
      ],
      skip: Math.max(f.offset ?? 0, 0),
      take: Math.min(Math.max(f.limit ?? 50, 1), 100),
    })
    return rows.map(toTransaction)
  },
  async countByUser(userId, f) {
    return prisma.transaction.count({ where: searchWhere(userId, f) })
  },
  async amountBounds(userId) {
    const r = await prisma.transaction.aggregate({
      where: { userId, status: { notIn: ["reversed", "duplicated"] } },
      _min: { amount: true },
      _max: { amount: true },
    })
    return { min: Number(r._min.amount ?? 0), max: Number(r._max.amount ?? 0) }
  },
  async findById(id) {
    const row = await prisma.transaction.findUnique({ where: { id } })
    return row ? toTransaction(row) : null
  },
  async update(input: UpdateTransaction) {
    const row = await prisma.$transaction(async (db) => {
      const old = await db.transaction.findUniqueOrThrow({
        where: { id: input.id },
      })
      const account = await db.financialAccount.findUniqueOrThrow({
        where: { id: old.accountId },
      })
      const currency = account.currency as CurrencyCode
      const oldMoney = Money.of(
        old.amount.toString(),
        old.currency as CurrencyCode
      )
      const delta = (direction: Direction, money: Money) =>
        money.currency === currency
          ? cashDelta(old.status, direction, money)
          : Money.zero(currency)
      if (input.amount.compare(oldMoney) !== 0 || input.direction !== old.direction)
        await assertNoThirdPartyEntry(db, old.id)
      const oldDelta = delta(old.direction as Direction, oldMoney)
      const newDelta = delta(input.direction, input.amount)
      if (!oldDelta.isZero || !newDelta.isZero) {
        const balance = Money.of(account.balance.toString(), currency)
          .add(newDelta)
          .subtract(oldDelta)
        await db.financialAccount.update({
          where: { id: account.id },
          data: { balance: balance.toDecimalString() },
        })
      }
      return db.transaction.update({
        where: { id: input.id },
        data: {
          generatedFromInstallment: false,
          categoryId: input.categoryId,
          transactionDate: input.date,
          description: input.description,
          amount: input.amount.toDecimalString(),
          currency: input.amount.currency,
          direction: input.direction,
          reviewed: true,
          ...(input.clearReconciliation
            ? { reconciliation: Prisma.DbNull }
            : {}),
        },
      })
    })
    return toTransaction(row)
  },
  async setCategory(transactionId: string, categoryId: string | null) {
    return toTransaction(
      await prisma.transaction.update({
        where: { id: transactionId },
        data: { categoryId, reviewed: true },
      })
    )
  },
  async setCategoryIfUncategorized(transactionId: string, categoryId: string) {
    const res = await prisma.transaction.updateMany({
      where: { id: transactionId, categoryId: null },
      data: { categoryId },
    })
    return res.count > 0
  },
  async setCreditKind(transactionId: string, creditKind: CreditKind, userId: string) {
    return toTransaction(
      await prisma.transaction.update({
        where: {
          id: transactionId,
          userId,
          direction: "credit",
          isInternal: false,
          creditKind: { in: ["income", "reimbursement"] },
        },
        data: creditKind === "income" ? { creditKind } : { creditKind, incomeSourceId: null },
      })
    )
  },
  async delete(transactionId: string) {
    await prisma.$transaction(async (db) => {
      const old = await db.transaction.findUniqueOrThrow({
        where: { id: transactionId },
      })
      await assertNoThirdPartyEntry(db, old.id)
      const account = await db.financialAccount.findUniqueOrThrow({
        where: { id: old.accountId },
      })
      const currency = account.currency as CurrencyCode
      const oldMoney = Money.of(
        old.amount.toString(),
        old.currency as CurrencyCode
      )
      const oldDelta = cashDelta(
        old.status,
        old.direction as Direction,
        oldMoney
      )
      if (!oldDelta.isZero) {
        const balance = Money.of(account.balance.toString(), currency).subtract(
          oldDelta
        )
        await db.financialAccount.update({
          where: { id: account.id },
          data: { balance: balance.toDecimalString() },
        })
      }
      await db.transaction.delete({ where: { id: transactionId } })
    })
  },
}

function searchWhere(userId: string, f: TransactionSearchFilters) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = { userId }
  if (f.direction) where.direction = f.direction
  if (f.categoryId) where.categoryId = f.categoryId
  if (f.bankName) where.account = { bank: { name: f.bankName } }
  if (f.from || f.to)
    where.transactionDate = {
      ...(f.from ? { gte: f.from } : {}),
      ...(f.to ? { lte: f.to } : {}),
    }
  if (f.amountMin != null || f.amountMax != null)
    where.amount = {
      ...(f.amountMin != null ? { gte: f.amountMin } : {}),
      ...(f.amountMax != null ? { lte: f.amountMax } : {}),
    }
  if (f.query) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const or: any[] = [
      { description: { contains: f.query, mode: "insensitive" } },
      { category: { name: { contains: f.query, mode: "insensitive" } } },
    ]
    for (const r of amountPrefixRanges(amountDigits(f.query)))
      or.push({ amount: { gte: r.gte, lt: r.lt } })
    where.OR = or
  }
  if (f.uncategorized) {
    where.categoryId = null
    where.status = { notIn: ["reversed", "duplicated"] }
    where.isInternal = false
    where.reviewed = false
  }
  if (f.settledOnly) {
    where.status = { notIn: ["reversed", "duplicated"] }
    where.NOT = {
      AND: [{ status: "pending" }, { recurringTemplateId: { not: null } }],
    }
  }
  if (f.currency) where.currency = f.currency
  if (f.recurringCandidates) {
    where.status = "confirmed"
    where.isInternal = false
    where.recurringTemplateId = null
    where.installmentItemId = null
    where.origin = { in: [...BANK_ORIGINS] }
  }
  return where
}

function periodWhere(range: PeriodRange) {
  const start = new Date(`${range.start}T00:00:00Z`)
  const end = new Date(`${range.end}T00:00:00Z`)
  end.setUTCDate(end.getUTCDate() + 1)
  return { transactionDate: { gte: start, lt: end } }
}
