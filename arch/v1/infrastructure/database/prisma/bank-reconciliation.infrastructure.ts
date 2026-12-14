import { prisma } from "./client.ts"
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

const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue

/** Vínculos que la regla de corrección mira; lo comparte la búsqueda del plugin. */
export function reconciliationLinks(m: {
  recurringTemplateId: string | null
  installmentItemId: string | null
  installmentPlanAsSource: unknown
  reimbursementsPaid: { amount: Prisma.Decimal }[]
  reimbursementsReceived: { amount: Prisma.Decimal }[]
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
    ].reduce((s, r) => s + Number(r.amount), 0),
  }
}

/** Una transacción Serializable por conciliación; recuerda lo leído en `loadState` para `apply`. */
function reconciliationTx(db: Prisma.TransactionClient): BankReconciliationTx {
  let loaded: {
    account: { id: string }
    rows: {
      id: string
      recurringTemplateId: string | null
      periodKey: string | null
      reconciliation: Prisma.JsonValue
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
            reimbursementsPaid: true,
            reimbursementsReceived: true,
            installmentPlanAsSource: true,
            installmentItem: { select: { plan: { select: { kind: true } } } },
          },
        }),
        db.category.findMany({
          where: { userId },
          select: { id: true, type: true },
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
        // Para proponer la categoría de un abono de ingreso: la regla aprendida por texto y, si no
        // hay, la categoría de ingreso más usada por el usuario.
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
            creditKind: m.creditKind as CreditKind | null,
            internalKind: m.internalKind as InternalKind | null,
            incomeSourceId: m.incomeSourceId,
            cardInstallment: m.installmentItem?.plan.kind === "card",
            updatedAt: m.updatedAt.toISOString(),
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
      // El cronograma, sus pagos, los saldos y el recibo se guardan juntos o se deshacen juntos.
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
      // La compra fuente ya consumió el cupo. Solo cambia la planificación pendiente;
      // las cuotas facturadas/fuera de la app y sus movimientos conservan hasta su versión.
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
        // El aviso conserva su ID y externalId. Solo se libera el compromiso sintético de ese período.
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
            transactionDate: new Date(c.after.date + "T00:00:00Z"),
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
        // El compromiso se convierte en el cargo real sin borrar ni duplicar el movimiento.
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
      // El monto del mes de cada programado que recibió un abono vinculado queda en lo recibido.
      for (const a of plan.incomeSourceAmounts ?? []) {
        const [year, month] = a.month.split("-").map(Number)
        await db.incomeSourceAmount.upsert({
          where: { sourceId_year_month: { sourceId: a.sourceId, year, month } },
          create: { sourceId: a.sourceId, year, month, amount: a.amount },
          update: { amount: a.amount },
        })
      }
      // Retenciones y cargos que un reverso anula: quedan `reversed` (no se borran), con evidencia.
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

/** Lock en memoria + advisory lock por usuario + transacción Serializable: todo el lote es atómico. */
export const bankReconciliationStore: BankReconciliationStore = {
  withUserLock: (userId, fn) =>
    withLock(`email:${userId}`, () =>
      prisma.$transaction(
        async (db) => {
          const [lock] = await db.$queryRaw<
            { locked: boolean }[]
          >`SELECT pg_try_advisory_xact_lock(hashtext(${userId})) AS locked`
          if (!lock.locked)
            throw new LockBusyError(
              "Hay una sincronización o conciliación en curso"
            )
          return fn(reconciliationTx(db))
        },
        { isolationLevel: "Serializable", timeout: 30000 }
      )
    ),
}
