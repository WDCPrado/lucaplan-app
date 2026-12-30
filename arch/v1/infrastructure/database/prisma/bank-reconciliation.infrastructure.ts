import { prisma } from "./client.ts"
import { OWN_CREDIT_PREFIX } from "./transfer-identifiers.ts"
import { LockBusyError, withLock } from "../../../../shared/mutex.ts"
import type {
  BankReconciliationStore,
  BankReconciliationTx,
} from "../../../domain/finance/bank-reconciliation.domain.ts"
import type {
  CreditKind,
  Direction,
  InternalKind,
} from "../../../domain/finance/finance.domain.ts"
import type { CurrencyCode } from "../../../domain/finance/money.ts"
import type { Periodicity } from "../../../domain/finance/recurring.domain.ts"
import { Prisma } from "./generated/client.ts"
import { periodOfDay, periodRange, type PeriodMode } from "../../../../shared/billing-cycle.ts"
import { domainErrorStatus } from "../../../application/domain-error-status.ts"
import { ReconciliationNotSavedError } from "../../../domain/finance/bank-reconciliation.domain.ts"
import type { BudgetedReimbursement } from "../../../domain/finance/reimbursement.domain.ts"
import { budgetPeriodSettings } from "./budget-period.infrastructure.ts"

const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue

export function reconciliationLinks(m: {
  recurringTemplateId: string | null
  installmentItemId: string | null
  installmentPlanAsSource: unknown
  reimbursementsPaid: { amount: Prisma.Decimal }[]
  reimbursementsReceived: { amount: Prisma.Decimal }[]
  thirdPartyEntries: { kind: string; amount: Prisma.Decimal }[]
}) {
  return {
    installmentItemId: m.installmentItemId,
    installmentOnly:
      !!m.installmentItemId &&
      !m.recurringTemplateId &&
      !m.installmentPlanAsSource,
    recurringOnly:
      !!m.recurringTemplateId &&
      !m.installmentItemId &&
      !m.installmentPlanAsSource,
    linked: !!(
      m.recurringTemplateId ||
      m.installmentItemId ||
      m.installmentPlanAsSource
    ),
    reimbursementAmount: [
      ...m.reimbursementsPaid,
      ...m.reimbursementsReceived,
      ...m.thirdPartyEntries.filter((e) => e.kind === "spent"),
    ].reduce((s, r) => s + Number(r.amount), 0),
  }
}

type PeriodSettings = Awaited<ReturnType<typeof budgetPeriodSettings>>

function budgetedReimbursements(
  effects: { treatment: string; mode: string; year: number; month: number }[],
  { overrides, holidays }: PeriodSettings
): { budgetedReimbursements?: BudgetedReimbursement[] } {
  return effects.length
    ? {
        budgetedReimbursements: effects.map((e) => ({
          manual: e.treatment === "manual",
          period: periodRange(e.year, e.month, e.mode as PeriodMode, overrides, holidays),
        })),
      }
    : {}
}

async function moveDate(
  db: Prisma.TransactionClient,
  userId: string,
  row: { id: string; reimbursementsPaid: { budgetEffects: { reimbursementId: string }[] }[] },
  date: string
) {
  const ids = row.reimbursementsPaid.flatMap((r) => r.budgetEffects.map((e) => e.reimbursementId))
  const where = { reimbursementId: { in: ids } }
  const effects = ids.length ? await db.reimbursementBudgetEffect.findMany({ where }) : []
  if (effects.length) await db.reimbursementBudgetEffect.deleteMany({ where })
  await db.transaction.update({
    where: { id: row.id, userId },
    data: { transactionDate: new Date(`${date}T00:00:00Z`) },
  })
  if (!effects.length) return
  const { overrides, holidays } = await budgetPeriodSettings(db, userId)
  await db.reimbursementBudgetEffect.createMany({
    data: effects.map((e) =>
      e.treatment === "manual"
        ? e
        : { ...e, ...periodOfDay(date, e.mode as PeriodMode, overrides, holidays) }
    ),
  })
}

function notSaved(error: unknown): unknown {
  if (domainErrorStatus(error) !== null) return error
  const text = error instanceof Error ? error.message : ""
  const protectedBy = /(?:REIMBURSEMENT|THIRD_PARTY)_PROTECTED: ([^\n`"\\]+)/.exec(text)?.[1]?.trim()
  const frames = error instanceof Error ? (error.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)).join("\n") : ""
  console.error("conciliación deshecha", (error as { code?: string })?.code ?? (error as Error)?.name, protectedBy ?? frames)
  return new ReconciliationNotSavedError(protectedBy, error)
}

function reconciliationTx(db: Prisma.TransactionClient): BankReconciliationTx {
  let loaded: {
    account: { id: string }
    rows: {
      id: string
      recurringTemplateId: string | null
      periodKey: string | null
      origin: string
      reconciliation: Prisma.JsonValue
      reimbursementsPaid: { budgetEffects: { reimbursementId: string }[] }[]
    }[]
  } | null = null
  return {
    async findReceipt(userId, token) {
      const receipt = await db.bankReconciliation.findUnique({
        where: { userId_token: { userId, token } },
      })
      return receipt && { input: receipt.input, result: receipt.result }
    },

    async loadState(userId, accountId) {
      const account = await db.financialAccount.findFirst({
        where: { id: accountId, userId },
        include: { buckets: { orderBy: { id: "asc" } } },
      })
      if (!account) return null
      const [rows, categories, links, loans, cards, learned, topIncome, sources, templates] =
        await Promise.all([
        db.transaction.findMany({
          where: { accountId: account.id, userId },
          orderBy: { id: "asc" },
          include: {
            reimbursementsPaid: { include: { budgetEffects: true } },
            reimbursementsReceived: true,
            thirdPartyEntries: { where: { voidedAt: null }, select: { kind: true, amount: true } },
            installmentPlanAsSource: true,
            installmentItem: { select: { plan: { select: { kind: true } } } },
          },
        }),
        db.category.findMany({
          where: { userId },
          select: { id: true, type: true, isActive: true },
          orderBy: { id: "asc" },
        }),
        db.emailBankLink.findMany({
          where: { userId, bankId: account.bankId },
          select: { lastBalanceReconciledAt: true },
        }),
        db.installmentPlan.findMany({
          where: {
            userId,
            accountId: account.id,
            kind: "loan",
            sourceTransactionId: null,
          },
          orderBy: { id: "asc" },
          include: {
            items: {
              orderBy: { index: "asc" },
              include: { transaction: { select: { id: true } } },
            },
          },
        }),
        db.installmentPlan.findMany({
          where: {
            userId,
            accountId: account.id,
            kind: "card",
            sourceTransactionId: { not: null },
          },
          orderBy: { id: "asc" },
          include: {
            items: {
              orderBy: { index: "asc" },
              include: { transaction: { select: { id: true } } },
            },
          },
        }),
        db.categorizationCorrection.findMany({
          where: { userId, direction: "credit", category: { type: "income" } },
          select: { normalizedText: true, categoryId: true },
          orderBy: { normalizedText: "asc" },
        }),
        db.transaction.groupBy({
          by: ["categoryId"],
          where: {
            userId,
            direction: "credit",
            isInternal: false,
            category: { type: "income" },
          },
          _count: { _all: true },
          orderBy: [{ _count: { categoryId: "desc" } }, { categoryId: "asc" }],
          take: 1,
        }),
        db.incomeSource.findMany({
          where: { userId },
          orderBy: { id: "asc" },
          include: { amounts: { orderBy: [{ year: "asc" }, { month: "asc" }] } },
        }),
        db.recurringTemplate.findMany({
          where: { userId, accountId, isActive: true },
          orderBy: { id: "asc" },
          include: {
            transactions: {
              where: { userId, periodKey: { not: null } },
              select: { id: true, periodKey: true },
              orderBy: { id: "asc" },
            },
          },
        }),
      ])
      loaded = { account, rows }
      const periods = await budgetPeriodSettings(db, userId)
      const legacyCutoff =
        links
          .map((l) => l.lastBalanceReconciledAt?.toISOString())
          .filter((d): d is string => !!d)
          .sort()
          .at(-1) ?? null
      return {
        state: {
          accountType: account.accountType,
          reconciledUntil: account.reconciledUntil?.toISOString() ?? null,
          learnedIncomeCategories: learned,
          topIncomeCategoryId: topIncome[0]?.categoryId ?? null,
          recurringTemplates: templates.map((t) => ({
            id: t.id,
            userId: t.userId,
            accountId: t.accountId,
            categoryId: t.categoryId,
            label: t.label,
            description: t.description,
            direction: t.direction as Direction,
            baseAmount: t.baseAmount.toString(),
            currency: t.currency as CurrencyCode,
            tolerancePct: t.tolerancePct,
            periodicity: t.periodicity as Periodicity,
            dayOfMonth: t.dayOfMonth,
            startDate: t.startDate.toISOString().slice(0, 10),
            endDate: t.endDate?.toISOString().slice(0, 10) ?? null,
            isActive: t.isActive,
            url: t.url,
            transactions: t.transactions,
          })),
          incomeSources: sources.map((src) => ({
            id: src.id,
            name: src.name,
            categoryId: src.categoryId,
            currency: src.currency,
            amount: Number(src.amount),
            dayOfMonth: src.dayOfMonth,
            startsOn: src.startsOn.toISOString().slice(0, 10),
            endsOn: src.endsOn?.toISOString().slice(0, 10) ?? null,
            amounts: src.amounts.map((a) => ({
              month: `${a.year}-${String(a.month).padStart(2, "0")}`,
              amount: Number(a.amount),
            })),
          })),
          buckets: account.buckets.map((b) => ({
            id: b.id,
            kind: b.kind,
            currency: b.currency,
            reconciledAt: b.reconciledAt?.toISOString() ?? legacyCutoff,
          })),
          movements: rows.map((m) => ({
            id: m.id,
            date: m.transactionDate.toISOString().slice(0, 10),
            description: m.description,
            amount: Number(m.amount),
            currency: m.currency,
            direction: m.direction,
            categoryId: m.categoryId,
            bucketId: m.bucketId,
            status: m.status,
            isInternal: m.isInternal,
            bankReceivedAt: m.bankReceivedAt?.toISOString() ?? null,
            ...reconciliationLinks(m),
            origin: m.origin,
            inferredOwnCredit: m.origin === "email" && !!m.externalId?.startsWith(OWN_CREDIT_PREFIX),
            creditKind: m.creditKind as CreditKind | null,
            internalKind: m.internalKind as InternalKind | null,
            incomeSourceId: m.incomeSourceId,
            cardInstallment: m.installmentItem?.plan.kind === "card",
            updatedAt: m.updatedAt.toISOString(),
            ...budgetedReimbursements(m.reimbursementsPaid.flatMap((r) => r.budgetEffects), periods),
          })),
          categories,
          loanPlans: loans.map((p) => ({
            id: p.id,
            currency: p.currency,
            categoryId: p.categoryId,
            totalAmount: Number(p.totalAmount),
            installmentsCount: p.installmentsCount,
            updatedAt: p.updatedAt.toISOString(),
            items: p.items.map((i) => ({
              id: i.id,
              index: i.index,
              amount: Number(i.amount),
              dueDate: i.dueDate.toISOString().slice(0, 10),
              transactionId: i.transaction?.id ?? null,
              paidOutsideApp: i.paidOutsideApp,
              updatedAt: i.updatedAt.toISOString(),
            })),
          })),
          cardPlans: cards.map((p) => ({
            id: p.id,
            sourceTransactionId: p.sourceTransactionId!,
            currency: p.currency,
            categoryId: p.categoryId,
            totalAmount: Number(p.totalAmount),
            installmentsCount: p.installmentsCount,
            updatedAt: p.updatedAt.toISOString(),
            items: p.items.map((i) => ({
              id: i.id,
              index: i.index,
              amount: Number(i.amount),
              dueDate: i.dueDate.toISOString().slice(0, 10),
              transactionId: i.transaction?.id ?? null,
              paidOutsideApp: i.paidOutsideApp,
              updatedAt: i.updatedAt.toISOString(),
            })),
          })),
        },
        version: {
          accountUpdatedAt: account.updatedAt.toISOString(),
          bucketVersions: account.buckets
            .map((b) => [b.id, b.updatedAt.toISOString()])
            .sort(),
        },
        beforeBuckets: account.buckets.map((b) => ({
          id: b.id,
          kind: b.kind,
          currency: b.currency,
          limit: Number(b.limitAmount),
          used: Number(b.used),
          available: Number(b.available),
          asOf: b.asOf?.toISOString() ?? null,
        })),
      }
    },

    async apply(userId, input, plan, token, now) {
      if (!loaded || loaded.account.id !== input.accountId)
        throw new Error("apply sin loadState de la misma cuenta")
      const { account, rows } = loaded
      for (const correction of plan.loanCorrections) {
        await db.installmentPlan.update({
          where: {
            id: correction.before.id,
            userId,
            accountId: account.id,
            kind: "loan",
          },
          data: { totalAmount: correction.after.totalAmount },
        })
        for (const item of correction.after.items) {
          await db.installmentItem.update({
            where: {
              id: item.id,
              planId: correction.before.id,
              plan: { userId },
            },
            data: { amount: item.amount },
          })
        }
      }
      for (const correction of plan.cardCorrections) {
        await db.installmentPlan.update({
          where: {
            id: correction.before.id,
            userId,
            accountId: account.id,
            kind: "card",
            sourceTransactionId: correction.before.sourceTransactionId,
          },
          data: { totalAmount: correction.after.totalAmount },
        })
        for (const item of correction.after.items) {
          if (
            item.transactionId ||
            item.paidOutsideApp ||
            correction.before.items.find((old) => old.id === item.id)
              ?.amount === item.amount
          )
            continue
          await db.installmentItem.update({
            where: {
              id: item.id,
              planId: correction.before.id,
              plan: { userId, accountId: account.id, kind: "card" },
              paidOutsideApp: false,
              transaction: { is: null },
            },
            data: { amount: item.amount },
          })
        }
      }
      for (const c of plan.corrections) {
        const row = rows.find((r) => r.id === c.before.id)!
        const { recurringTemplateId, periodKey } = c.after
        const link = recurringTemplateId && periodKey ? { recurringTemplateId, periodKey } : null
        if (link) {
          await db.transaction.deleteMany({
            where: {
              ...link,
              userId,
              accountId: account.id,
              status: "pending",
              origin: "system",
              externalId: null,
              installmentItemId: null,
            },
          })
        }
        await db.transaction.update({
          where: { id: row.id, userId },
          data: {
            ...link,
            ...(row.origin === "receipt" ? { origin: "statement" } : {}),
            description: c.after.description,
            amount: c.after.amount,
            currency: c.after.currency,
            categoryId: c.after.categoryId,
            bucketId: c.after.bucketId,
            ...("incomeSourceId" in c.after ? { incomeSourceId: c.after.incomeSourceId ?? null } : {}),
            reviewed: true,
            reconciliation: json({
              source: plan.source,
              evidence: c.after.evidence,
              recurringSettlement: c.after.settleRecurringCharge === true,
              recurringTemplateId: link?.recurringTemplateId ?? row.recurringTemplateId,
              ...(c.after.correctedLoanPlanId
                ? { correctedLoanPlanId: c.after.correctedLoanPlanId }
                : {}),
              bankPostingDate: c.after.date,
              snapshotAt: plan.snapshotAt,
              reconciledAt: now.toISOString(),
              original: row.reconciliation ?? c.before,
            }),
          },
        })
        if (c.after.date !== c.before.date) await moveDate(db, userId, row, c.after.date)
      }
      const addedIds: string[] = []
      for (const a of plan.additions) {
        const data = {
          userId,
          accountId: account.id,
          transactionDate: new Date(a.date + "T00:00:00Z"),
          description: a.description,
          amount: a.amount,
          currency: a.currency,
          categoryId: a.categoryId,
          bucketId: a.bucketId,
          direction: a.direction,
          isInternal: a.isInternal,
          origin: "statement",
          status: "confirmed",
          creditKind: a.creditKind ?? null,
          internalKind: a.internalKind ?? null,
          reversalOfId: a.reversalOfId ?? null,
          incomeSourceId: a.incomeSourceId ?? null,
          recurringTemplateId: a.recurringTemplateId ?? null,
          periodKey: a.periodKey ?? null,
          reviewed: true,
          reconciliation: json({
            source: plan.source,
            evidence: a.evidence,
            distinctFrom: a.distinctFrom ?? [],
            bankPostingDate: a.date,
            snapshotAt: plan.snapshotAt,
            reconciledAt: now.toISOString(),
          }),
        }
        const pending = a.recurringTemplateId && rows.find(
          (r) => r.recurringTemplateId === a.recurringTemplateId && r.periodKey === a.periodKey
        )
        const added = pending
          ? await db.transaction.update({
              where: {
                id: pending.id,
                userId,
                accountId: account.id,
                recurringTemplateId: a.recurringTemplateId,
                periodKey: a.periodKey,
                status: "pending",
                origin: "system",
              },
              data,
            })
          : await db.transaction.create({ data })
        addedIds.push(added.id)
      }
      const voided = [
        ...plan.retentions.map((r) => ({ id: r.before.id, evidence: r.evidence })),
        ...plan.additions.flatMap((a, i) =>
          a.reversalOfId
            ? [{ id: a.reversalOfId, evidence: a.evidence, reversedBy: addedIds[i] }]
            : []
        ),
      ]
      for (const v of voided) {
        const row = rows.find((r) => r.id === v.id)!
        await db.transaction.update({
          where: { id: v.id, userId, status: "confirmed" },
          data: {
            status: "reversed",
            reconciliation: json({
              source: plan.source,
              evidence: v.evidence,
              ...("reversedBy" in v ? { reversedBy: v.reversedBy } : { retention: true }),
              snapshotAt: plan.snapshotAt,
              reconciledAt: now.toISOString(),
              original: row.reconciliation ?? null,
            }),
          },
        })
      }
      for (const b of plan.projectedBuckets)
        await db.balanceBucket.update({
          where: { id: b.id, userId },
          data: {
            limitAmount: b.limit,
            used: b.used,
            available: b.available,
            reconciledAt: new Date(plan.snapshotAt),
            asOf: plan.replayedIds.length ? now : new Date(plan.snapshotAt),
          },
        })
      const cash = plan.projectedBuckets.find((b) => b.kind === "cash")
      const national = plan.projectedBuckets.find(
        (b) => b.kind === "credit_national"
      )
      const reconciledUntil = new Date(plan.snapshotAt)
      await db.financialAccount.update({
        where: { id: account.id, userId },
        data: {
          balance: cash ? cash.available : -(national?.used ?? 0),
          reconciledUntil,
        },
      })
      const result = json({
        dryRun: false,
        ...plan,
        addedIds,
        appliedAt: now.toISOString(),
        reconciledUntil: reconciledUntil.toISOString(),
      })
      await db.bankReconciliation.create({
        data: {
          userId,
          accountId: account.id,
          token,
          input: json(input),
          result,
        },
      })
      return result
    },
  }
}

export const bankReconciliationStore: BankReconciliationStore = {
  withUserLock: (userId, fn) =>
    withLock(`email:${userId}`, () => {
      const rolledBack = { error: null as unknown }
      return prisma.$transaction(
        async (db) => {
          const [lock] = await db.$queryRaw<
            { locked: boolean }[]
          >`SELECT pg_try_advisory_xact_lock(hashtext(${userId})) AS locked`
          if (!lock.locked)
            throw new LockBusyError(
              "Hay una sincronización o conciliación en curso"
            )
          try {
            return await fn(reconciliationTx(db))
          } catch (error) {
            rolledBack.error = notSaved(error)
            throw rolledBack.error
          }
        },
        { isolationLevel: "Serializable", timeout: 30000 }
      ).catch((error) => {
        if (rolledBack.error) throw rolledBack.error
        const conflict = (error as { code?: string }).code === "P2034" || (error as Error).message === "TransactionWriteConflict"
        throw conflict ? notSaved(error) : error
      })
    }),
}
