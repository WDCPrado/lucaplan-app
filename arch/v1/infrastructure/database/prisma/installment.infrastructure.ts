import { parseLoanPayment } from "../../../domain/finance/bank-text.ts"
import { prisma } from "./client.ts"
import { Prisma } from "./generated/client.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import { assertNoThirdPartyEntry } from "./third-party-fund.infrastructure.ts"
import {
  type InstallmentKind,
  type InstallmentPlan,
  type InstallmentPlanRepository,
  InstallmentItemAlreadySettledError,
  InvalidInstallmentPlanError,
} from "../../../domain/finance/installment.domain.ts"

class NotAdopted extends Error {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toPlan(row: any): InstallmentPlan {
  const currency = row.currency as CurrencyCode
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind as InstallmentKind,
    accountId: row.accountId,
    categoryId: row.categoryId,
    sourceTransactionId: row.sourceTransactionId ?? null,
    projected: row.projected ?? false,
    projectedRecurringId: row.projectedRecurringId ?? null,
    projectedRecurringKey: row.projectedRecurringKey ?? null,
    description: row.description,
    totalAmount: Money.of(row.totalAmount.toString(), currency),
    currency,
    installmentsCount: row.installmentsCount,
    startDate: row.startDate,
    dayOfMonth: row.dayOfMonth,
    tolerancePct: row.tolerancePct,
    completedAt: row.completedAt ?? null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    items: (row.items ?? []).map((i: any) => ({
      id: i.id,
      index: i.index,
      dueDate: i.dueDate,
      amount: Money.of(i.amount.toString(), currency),
      transactionId: i.transaction?.id ?? null,
      paidOutsideApp: i.paidOutsideApp,
      manualTransaction:
        i.transaction?.generatedFromInstallment === true && i.transaction.externalId === null,
    })),
  }
}

const withItems = {
  items: {
    orderBy: { index: "asc" },
    include: {
      transaction: { select: { id: true, externalId: true, generatedFromInstallment: true } },
    },
  },
} as const

function samePlanForEdit(current: InstallmentPlan, expected: InstallmentPlan): boolean {
  return (
    current.id === expected.id &&
    current.userId === expected.userId &&
    current.kind === expected.kind &&
    current.accountId === expected.accountId &&
    current.categoryId === expected.categoryId &&
    current.sourceTransactionId === expected.sourceTransactionId &&
    !!current.projected === !!expected.projected &&
    (current.projectedRecurringId ?? null) === (expected.projectedRecurringId ?? null) &&
    (current.projectedRecurringKey ?? null) === (expected.projectedRecurringKey ?? null) &&
    current.description === expected.description &&
    current.currency === expected.currency &&
    current.totalAmount.compare(expected.totalAmount) === 0 &&
    current.installmentsCount === expected.installmentsCount &&
    current.startDate.getTime() === expected.startDate.getTime() &&
    current.dayOfMonth === expected.dayOfMonth &&
    current.tolerancePct === expected.tolerancePct &&
    current.completedAt?.getTime() === expected.completedAt?.getTime() &&
    current.items.length === expected.items.length &&
    current.items.every((item) => {
      const old = expected.items.find((i) => i.id === item.id)
      return (
        old &&
        item.index === old.index &&
        item.dueDate.getTime() === old.dueDate.getTime() &&
        item.amount.compare(old.amount) === 0 &&
        item.transactionId === old.transactionId &&
        item.paidOutsideApp === old.paidOutsideApp
      )
    })
  )
}

export const installmentPlanRepository: InstallmentPlanRepository = {
  async listByUser(userId) {
    return (
      await prisma.installmentPlan.findMany({
        where: { userId },
        include: withItems,
        orderBy: { createdAt: "desc" },
      })
    ).map(toPlan)
  },
  async listActiveByAccount(accountId, kind) {
    return (
      await prisma.installmentPlan.findMany({
        where: { accountId, kind, completedAt: null },
        include: withItems,
        orderBy: { createdAt: "asc" },
      })
    ).map(toPlan)
  },
  async listLoanPlansForPayment(accountId) {
    return (
      await prisma.installmentPlan.findMany({
        where: {
          accountId,
          kind: "loan",
          OR: [
            { completedAt: null },
            {
              items: {
                some: { transaction: { is: { externalId: null, generatedFromInstallment: true } } },
              },
            },
          ],
        },
        include: withItems,
        orderBy: { createdAt: "asc" },
      })
    ).map(toPlan)
  },
  async findById(id) {
    const row = await prisma.installmentPlan.findUnique({
      where: { id },
      include: withItems,
    })
    return row ? toPlan(row) : null
  },
  async findByTransaction(transactionId) {
    const row = await prisma.installmentPlan.findFirst({
      where: {
        OR: [
          { sourceTransactionId: transactionId },
          { items: { some: { transaction: { id: transactionId } } } },
        ],
      },
      include: withItems,
    })
    return row ? toPlan(row) : null
  },
  async create(input, items) {
    return toPlan(
      await prisma.installmentPlan.create({
        data: {
          userId: input.userId,
          kind: input.kind,
          accountId: input.accountId,
          categoryId: input.categoryId,
          projected: input.projected ?? false,
          projectedRecurringId: input.projectedRecurringId,
          projectedRecurringKey: input.projectedRecurringKey,
          description: input.description,
          totalAmount: input.totalAmount.toDecimalString(),
          currency: input.totalAmount.currency,
          installmentsCount: input.installmentsCount,
          startDate: input.startDate,
          dayOfMonth: input.dayOfMonth,
          tolerancePct: input.tolerancePct,
          items: {
            create: items.map((i) => ({
              index: i.index,
              dueDate: i.dueDate,
              amount: i.amount.toDecimalString(),
            })),
          },
        },
        include: withItems,
      })
    )
  },
  async delete(id, restoreSourceTransactionId = null) {
    await prisma.$transaction(async (db) => {
      if (restoreSourceTransactionId)
        await db.transaction.update({
          where: { id: restoreSourceTransactionId },
          data: { isInternal: false, internalKind: null },
        })
      await db.installmentPlan.delete({ where: { id } })
    })
  },
  async registerItemTransaction(plan, itemId, date, amount) {
    if (plan.projected) return false
    const item = await prisma.installmentItem.findUnique({
      where: { id: itemId },
      include: { transaction: { select: { id: true } } },
    })
    if (!item || item.transaction || item.paidOutsideApp) return false
    const bucket =
      plan.kind === "card"
        ? await prisma.balanceBucket.findFirst({
            where: {
              userId: plan.userId,
              accountId: plan.accountId,
              kind: amount.currency === "USD" ? "credit_international" : "credit_national",
              currency: amount.currency,
            },
            select: { id: true },
          })
        : null
    try {
      await prisma.transaction.create({
        data: {
          userId: plan.userId,
          accountId: plan.accountId,
          bucketId: bucket?.id ?? null,
          categoryId: plan.categoryId,
          installmentItemId: itemId,
          transactionDate: date,
          description: `${plan.description} · cuota ${item.index}/${plan.installmentsCount}`,
          amount: amount.toDecimalString(),
          currency: amount.currency,
          direction: "debit",
          status: "confirmed",
          reviewed: true,
          generatedFromInstallment: true,
          origin: "system",
        },
      })
      return true
    } catch {
      return false
    }
  },
  async adoptTransaction(plan, itemId, transactionId) {
    return prisma
      .$transaction(async (db) => {
        const item = await db.installmentItem.findUnique({
          where: { id: itemId },
          include: {
            transaction: { select: { id: true, externalId: true, generatedFromInstallment: true } },
          },
        })
        if (!item || item.paidOutsideApp) return false
        if (item.transaction) {
          if (item.transaction.externalId !== null || !item.transaction.generatedFromInstallment)
            return false
          const incoming = await db.transaction.findUnique({
            where: { id: transactionId },
            select: { externalId: true, installmentItemId: true },
          })
          if (!incoming || incoming.externalId === null || incoming.installmentItemId !== null)
            return false
          const removed = await db.transaction.deleteMany({
            where: {
              id: item.transaction.id,
              externalId: null,
              generatedFromInstallment: true,
              reimbursementsPaid: { none: {} },
              reimbursementsReceived: { none: {} },
              recurringTemplateId: null,
            },
          })
          if (removed.count === 0) throw new NotAdopted()
        }
        const { count } = await db.transaction.updateMany({
          where: { id: transactionId, installmentItemId: null, recurringTemplateId: null },
          data: {
            categoryId: plan.categoryId,
            installmentItemId: itemId,
            reviewed: true,
          },
        })
        if (count === 0) throw new NotAdopted()
        return true
      })
      .catch((e) => {
        if (e instanceof NotAdopted) return false
        throw e
      })
  },
  async markPaidOutsideApp(itemIds) {
    await prisma.installmentItem.updateMany({
      where: { id: { in: itemIds }, transaction: null },
      data: { paidOutsideApp: true },
    })
  },
  async updateItems(updates, expectedPlan) {
    await prisma.$transaction(async (db) => {
      const changed = () => new InvalidInstallmentPlanError(
        "El plan cambió; vuelve a consultar sus cuotas antes de editar"
      )
      const { count } = await db.installmentPlan.updateMany({
        where: {
          id: expectedPlan.id,
          userId: expectedPlan.userId,
          totalAmount: expectedPlan.totalAmount.toDecimalString(),
        },
        data: { totalAmount: expectedPlan.totalAmount.toDecimalString() },
      })
      if (count !== 1) throw changed()
      const current = await db.installmentPlan.findFirst({
        where: { id: expectedPlan.id, userId: expectedPlan.userId },
        include: withItems,
      })
      if (!current || !samePlanForEdit(toPlan(current), expectedPlan))
        throw changed()
      for (const u of updates) {
        const item = await db.installmentItem.update({
          where: {
            id: u.itemId,
            planId: expectedPlan.id,
            plan: { userId: expectedPlan.userId },
          },
          data: {
            amount: u.amount.toDecimalString(),
            ...(u.dueDate ? { dueDate: u.dueDate } : {}),
          },
          include: {
            transaction: {
              select: { id: true, amount: true, transactionDate: true },
            },
          },
        })
        const tx = item.transaction
        if (tx) {
          const day = (d: Date) => d.toISOString().slice(0, 10)
          const changed =
            !tx.amount.equals(u.amount.toDecimalString()) ||
            (!!u.dueDate && day(u.dueDate) !== day(tx.transactionDate))
          if (!tx.amount.equals(u.amount.toDecimalString())) await assertNoThirdPartyEntry(db, tx.id)
          await db.transaction.update({
            where: { id: tx.id },
            data: {
              amount: u.amount.toDecimalString(),
              ...(u.dueDate ? { transactionDate: u.dueDate } : {}),
              ...(changed ? { reconciliation: Prisma.DbNull } : {}),
            },
          })
        }
      }
    })
  },
  async setCategory(planId, categoryId) {
    await prisma.$transaction([
      prisma.installmentPlan.update({
        where: { id: planId },
        data: { categoryId },
      }),
      prisma.transaction.updateMany({
        where: {
          OR: [
            { installmentItem: { planId } },
            { installmentPlanAsSource: { id: planId } },
          ],
        },
        data: { categoryId },
      }),
    ])
  },
  async markCompleted(planId, at) {
    await prisma.installmentPlan.update({
      where: { id: planId },
      data: { completedAt: at },
    })
  },
  async reopen(planId) {
    await prisma.installmentPlan.update({
      where: { id: planId },
      data: { completedAt: null },
    })
  },
  async confirmProjection(plan, transactionId, sourceAmount, total, amounts) {
    await prisma.$transaction(async db => {
      const changed = () => new InvalidInstallmentPlanError("La proyección o el cargo cambió; vuelve a revisar")
      const lock = await db.installmentPlan.updateMany({
        where: { id: plan.id, userId: plan.userId, projected: true, sourceTransactionId: null },
        data: { totalAmount: plan.totalAmount.toDecimalString() },
      })
      const current = await db.installmentPlan.findFirst({ where: { id: plan.id, userId: plan.userId }, include: withItems })
      if (lock.count !== 1 || !current || !samePlanForEdit(toPlan(current), plan)) throw changed()
      const source = await db.transaction.updateMany({
        where: {
          id: transactionId, userId: plan.userId, accountId: plan.accountId,
          currency: plan.currency, amount: sourceAmount.toDecimalString(), direction: "debit", status: "confirmed",
          isInternal: false, installmentItemId: null, installmentPlanAsSource: { is: null },
          recurringTemplateId: plan.projectedRecurringId ?? null,
          ...(plan.projectedRecurringId ? { periodKey: plan.projectedRecurringKey } : {}),
          reimbursementsPaid: { none: {} }, reimbursementsReceived: { none: {} },
        },
        data: { isInternal: true, internalKind: "installment_source", reviewed: true, categoryId: plan.categoryId },
      })
      if (source.count !== 1) throw changed()
      for (let i = 0; i < plan.items.length; i++) {
        await db.installmentItem.update({ where: { id: plan.items[i].id }, data: { amount: amounts[i].toDecimalString() } })
      }
      await db.installmentPlan.update({ where: { id: plan.id }, data: { projected: false, sourceTransactionId: transactionId, totalAmount: total.toDecimalString() } })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  },
  async neutralizeSourceTransaction(planId, transactionId) {
    await prisma.$transaction(async (db) => {
      await db.transaction.update({
        where: { id: transactionId },
        data: { isInternal: true, reviewed: true },
      })
      await db.installmentPlan.update({
        where: { id: planId },
        data: { sourceTransactionId: transactionId },
      })
    })
  },
  async listLinkCandidates(userId, around, accountId) {
    const window = 45 * 86_400_000
    const rows = await prisma.transaction.findMany({
      where: {
        userId,
        ...(accountId ? { accountId } : {}),
        installmentItemId: null,
        isInternal: false,
        direction: "debit",
        status: "confirmed",
        transactionDate: {
          gte: new Date(around.getTime() - window),
          lte: new Date(around.getTime() + window),
        },
      },
      select: {
        id: true,
        description: true,
        amount: true,
        currency: true,
        transactionDate: true,
        categoryId: true,
        account: { select: { name: true } },
      },
      take: 50,
    })
    return rows
      .map((r) => ({
        transactionId: r.id,
        description: r.description,
        amount: Money.of(r.amount.toString(), r.currency as CurrencyCode),
        date: r.transactionDate,
        accountName: r.account.name,
        categoryId: r.categoryId ?? null,
      }))
      .sort(
        (a, b) =>
          Math.abs(a.date.getTime() - around.getTime()) -
          Math.abs(b.date.getTime() - around.getTime())
      )
  },
  async unlinkTransaction(transactionId) {
    await prisma.transaction.update({
      where: { id: transactionId },
      data: { installmentItemId: null, generatedFromInstallment: false },
    })
  },
  async moveItemTransaction(transactionId, to, from) {
    await prisma.$transaction(async (db) => {
      const { count } = await db.transaction.updateMany({
        where: { id: transactionId, installmentItemId: from.itemId },
        data: { installmentItemId: null },
      })
      if (count === 0)
        throw new InvalidInstallmentPlanError("Ese pago ya no está en esa cuota")
      if (from.plan.completedAt)
        await db.installmentPlan.update({
          where: { id: from.plan.id },
          data: { completedAt: null },
        })
      if (!to) return
      const item = await db.installmentItem.findUnique({
        where: { id: to.itemId },
        include: { transaction: { select: { id: true } } },
      })
      if (!item || item.transaction || item.paidOutsideApp)
        throw new InstallmentItemAlreadySettledError()
      await db.transaction.update({
        where: { id: transactionId },
        data: {
          categoryId: to.plan.categoryId,
          installmentItemId: to.itemId,
          reviewed: true,
        },
      })
    })
  },
  async listUnclaimedLoanPayments(userId, accountId) {
    const rows = await prisma.transaction.findMany({
      where: {
        userId,
        accountId,
        installmentItemId: null,
        isInternal: false,
        direction: "debit",
        status: "confirmed",
        recurringTemplateId: null,
        description: { contains: "pago", mode: "insensitive" },
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        transactionDate: true,
        description: true,
      },
      orderBy: { transactionDate: "asc" },
    })
    return rows.flatMap((r) => {
      const payment = parseLoanPayment(r.description)
      if (!payment) return []
      return [{
        transactionId: r.id,
        accountId,
        amount: Money.of(r.amount.toString(), r.currency as CurrencyCode),
        date: r.transactionDate,
        ...payment,
      }]
    })
  },
}
