// PostgreSQL real en CI; solo una base local desechable, nunca DATABASE_URL del usuario.
import assert from "node:assert/strict"
import { reconciliationPreviewSchema, type BankReconciliationInput } from "../lib/schemas/bank-reconciliation.ts"
import type { BankReconciliationPlan } from "../arch/v1/domain/finance/bank-reconciliation.domain.ts"

const url = new URL(
  process.env.INSTALLMENT_TEST_DATABASE_URL ?? "http://missing"
)
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  url.pathname !== "/loan_correction_test"
)
  throw new Error(
    "INSTALLMENT_TEST_DATABASE_URL debe apuntar a la base local aislada loan_correction_test"
  )
process.env.DATABASE_URL = url.toString()
const { prisma } =
  await import("../arch/v1/infrastructure/database/prisma/client.ts")
const { bankReconciliationStore } =
  await import("../arch/v1/infrastructure/database/prisma/bank-reconciliation.infrastructure.ts")
const { reconcileBankAccount, planBankReconciliation } =
  await import("../arch/v1/application/finance-use-cases/bank-reconciliation.ts")
const { installmentPlanRepository } =
  await import("../arch/v1/infrastructure/database/prisma/installment.infrastructure.ts")
const { outstanding } =
  await import("../arch/v1/domain/finance/installment.domain.ts")
const { Money } = await import("../arch/v1/domain/finance/money.ts")
const { decideEmailNotice } =
  await import("../arch/v1/domain/finance/bank-reconciliation.domain.ts")

const userId = `loan-test-${crypto.randomUUID()}`
const now = new Date("2026-11-03T18:00:00Z")
// Este caso no salda planes card; su listado independiente ya tiene pruebas propias.
const deps = {
  bankReconciliation: bankReconciliationStore,
  installments: { listActiveByAccount: async () => [] },
}
try {
  const bank = await prisma.bank.create({ data: { userId, name: "Loan QA" } })
  const account = await prisma.financialAccount.create({
    data: {
      userId,
      bankId: bank.id,
      name: "Tarjeta demo",
      accountType: "credit_card",
      currency: "CLP",
      balance: -400000,
    },
  })
  const bucket = await prisma.balanceBucket.create({
    data: {
      userId,
      accountId: account.id,
      kind: "credit_national",
      currency: "CLP",
      limitAmount: 1000000,
      used: 400000,
      available: 600000,
    },
  })
  const category = await prisma.category.create({
    data: { userId, name: "Avance demo", type: "expense" },
  })
  const loan = await prisma.installmentPlan.create({
    data: {
      userId,
      accountId: account.id,
      categoryId: category.id,
      kind: "loan",
      description: "Avance QA",
      totalAmount: 335000,
      currency: "CLP",
      installmentsCount: 3,
      startDate: new Date("2026-09-22"),
      dayOfMonth: 22,
      items: {
        create: [1, 2, 3].map((index) => ({
          index,
          amount: 111627,
          dueDate: new Date(`2026-${String(index + 8).padStart(2, "0")}-22`),
        })),
      },
    },
    include: { items: { orderBy: { index: "asc" } } },
  })
  const payments = []
  for (const [i, amount] of [111666, 111627].entries()) {
    payments.push(
      await prisma.transaction.create({
        data: {
          userId,
          accountId: account.id,
          categoryId: category.id,
          installmentItemId: loan.items[i].id,
          description: "Avance QA",
          amount,
          currency: "CLP",
          direction: "debit",
          status: "confirmed",
          externalId: i === 0 ? "demo-loan-email" : null,
          origin: i === 0 ? "email" : "statement",
          transactionDate: new Date(`2026-0${i + 8}-22`),
        },
      })
    )
  }
  const input: BankReconciliationInput = {
    accountId: account.id,
    snapshotAt: "2026-11-02T21:00:00Z",
    source: "Cartola QA",
    buckets: [
      {
        kind: "credit_national",
        currency: "CLP",
        limit: 1000000,
        used: 400000,
        available: 600000,
      },
    ],
    corrections: [],
    additions: [],
    includedSameDayIds: [],
    loanCorrections: [
      {
        planId: loan.id,
        totalAmount: 334881,
        evidence: "Avance QA, 3 cuotas de 111627",
        items: loan.items.map((i) => ({ itemId: i.id, amount: 111627 })),
      },
    ],
  }
  const read = async () => ({
    plan: await prisma.installmentPlan.findFirstOrThrow({
      where: { id: loan.id, userId },
      include: { items: { orderBy: { index: "asc" } } },
    }),
    payments: await prisma.transaction.findMany({
      where: { userId, accountId: account.id },
      orderBy: { transactionDate: "asc" },
    }),
    bucket: await prisma.balanceBucket.findFirstOrThrow({
      where: { id: bucket.id, userId },
    }),
    receipts: await prisma.bankReconciliation.count({ where: { userId } }),
  })
  const before = await read()
  const preview = async () =>
    (await reconcileBankAccount(
      deps,
      userId,
      input,
      undefined,
      now
    )) as BankReconciliationPlan & { previewToken: string }
  const first = await preview()
  assert.deepEqual(await read(), before, "previsualizar no escribe")
  assert.equal(first.loanCorrections[0].outstandingBefore, 111707)
  assert.equal(first.loanCorrections[0].outstandingAfter, 111627)

  // Falla DESPUÉS de escribir plan, ítems, pagos, buckets y recibo: todo debe volver atrás.
  await assert.rejects(
    bankReconciliationStore.withUserLock(userId, async (tx) => {
      const state = await tx.loadState(userId, account.id)
      assert.ok(state)
      const plan = {
        ...planBankReconciliation(state.state, input, now),
        beforeBuckets: state.beforeBuckets,
      }
      await tx.apply(userId, input, plan, "rollback-test", now)
      throw new Error("fallo simulado después del recibo")
    }),
    /fallo simulado/
  )
  assert.deepEqual(await read(), before, "rollback conserva todas las filas")

  await prisma.installmentPlan.update({
    where: { id: loan.id, userId },
    data: { description: "Avance QA revisado" },
  })
  await assert.rejects(
    reconcileBankAccount(deps, userId, input, first.previewToken, now),
    /repite/
  )
  const { previewToken } = await preview()
  await assert.rejects(
    reconcileBankAccount(deps, "otro-usuario", input, previewToken, now),
    /no pertenece/
  )
  const otherPlan = {
    ...input,
    loanCorrections: [{ ...input.loanCorrections![0], planId: "ajeno" }],
  }
  await assert.rejects(
    reconcileBankAccount(deps, userId, otherPlan, undefined, now),
    /ajeno/
  )

  const applied = await reconcileBankAccount(
    deps,
    userId,
    input,
    previewToken,
    now
  )
  assert.deepEqual(
    await reconcileBankAccount(deps, userId, input, previewToken, now),
    applied
  )
  const after = await read()
  assert.equal(Number(after.plan.totalAmount), 334881)
  assert.equal(after.receipts, 1)
  assert.deepEqual(
    after.plan.items.map((i) => [i.id, i.dueDate, i.paidOutsideApp]),
    before.plan.items.map((i) => [i.id, i.dueDate, i.paidOutsideApp])
  )
  assert.deepEqual(
    after.payments.map((p) => [
      p.id,
      p.installmentItemId,
      p.externalId,
      p.transactionDate,
    ]),
    payments.map((p) => [
      p.id,
      p.installmentItemId,
      p.externalId,
      p.transactionDate,
    ])
  )
  assert.deepEqual(
    after.payments.map((p) => Number(p.amount)),
    [111627, 111627]
  )
  assert.equal(after.payments[0].bucketId, bucket.id)
  assert.equal(
    after.payments[1].reconciliation,
    null,
    "no toca conciliación de pagos sin cambio"
  )
  assert.equal(Number(after.bucket.used), 400000)
  assert.equal(Number(after.bucket.available), 600000)
  assert.equal(after.plan.items.length, 3)
  const domain = await installmentPlanRepository.findById(loan.id)
  assert.ok(domain)
  assert.equal(
    outstanding(
      domain,
      after.payments.map((p) => Money.of(Number(p.amount), "CLP"))
    ).toMajor(),
    111627
  )
  const corrected = after.payments[0]
  const audit = corrected.reconciliation as {
    correctedLoanPlanId: string
    original: { amount: number }
    evidence: string
  }
  assert.equal(audit.correctedLoanPlanId, loan.id)
  assert.equal(audit.original.amount, 111666)
  assert.equal(audit.evidence, input.loanCorrections![0].evidence)
  assert.deepEqual(
    decideEmailNotice(
      {
        date: "2026-08-22",
        description: "Avance QA",
        amount: 111666,
        currency: "CLP",
        direction: "debit",
      },
      { reconciled: !!corrected.reconciliation },
      []
    ),
    { kind: "keep" },
    "el correo no pisa la corrección"
  )
  console.log(
    "Loan reconciliation: preview, ownership, stale token, rollback, identity, balances, audit and retry OK"
  )
  // La cartola es el primer aviso. El pendiente no es un segundo pago ni un duplicado bancario.
  const template = await prisma.recurringTemplate.create({
    data: {
      userId,
      accountId: account.id,
      categoryId: category.id,
      description: "Seguro 360",
      label: "Seguro",
      baseAmount: 10000,
      tolerancePct: 5,
      currency: "CLP",
      direction: "debit",
      dayOfMonth: 2,
      startDate: new Date("2026-11-02"),
    },
  })
  const period = { recurringTemplateId: template.id, periodKey: "2026-11" }
  const pending = await prisma.transaction.create({
    data: {
      ...period,
      userId,
      accountId: account.id,
      categoryId: category.id,
      description: "Seguro 360",
      amount: 10000,
      currency: "CLP",
      direction: "debit",
      transactionDate: new Date("2026-11-02"),
      origin: "system",
      status: "pending",
    },
  })
  const { proponerConciliacion } =
    await import("../arch/v1/application/finance-use-cases/propose-reconciliation.ts")
  const proposal = await proponerConciliacion(deps, userId, account.id, {
    source: "Cartola de prueba",
    snapshotAt: "2026-11-03T16:00:00Z",
    buckets: input.buckets,
    rows: [
      {
        date: "2026-11-02",
        description: "Cargo Seguro 360",
        amount: 10500,
        currency: "CLP",
        direction: "debit",
        kind: "purchase",
      },
    ],
  })
  assert.deepEqual(proposal.ambiguous, [])
  const statement = proposal.reconcileInput
  const check = reconciliationPreviewSchema.parse(
    await reconcileBankAccount(deps, userId, statement, undefined, now)
  )
  assert.equal(check.additions[0]?.recurringTemplateId, template.id)
  assert.ok(await prisma.transaction.findUnique({ where: { id: pending.id } }))
  assert.ok(check.previewToken)
  for (let retry = 0; retry < 2; retry++)
    await reconcileBankAccount(deps, userId, statement, check.previewToken, now)
  const charges = await prisma.transaction.findMany({
    where: { userId, ...period },
  })
  assert.deepEqual(
    charges.map((t) => [
      t.status,
      t.origin,
      Number(t.amount),
      t.description,
      t.categoryId,
    ]),
    [["confirmed", "statement", 10500, "Cargo Seguro 360", category.id]]
  )
  assert.deepEqual(
    decideEmailNotice(
      {
        date: "2026-11-02",
        direction: "debit",
        description: "Seguro 360",
        amount: 10500,
        currency: "CLP",
      },
      null,
      charges.map((t) => ({
        id: t.id,
        date: "2026-11-02",
        direction: t.direction,
        description: t.description,
        amount: Number(t.amount),
        currency: t.currency,
      }))
    ),
    { kind: "link", id: charges[0].id }
  )
  assert.equal(charges[0].id, pending.id)
  // Al mes siguiente llega primero un aviso fuera de tolerancia. La cartola trae el cobro real.
  const december = { ...period, periodKey: "2026-12" }
  const common = {
    userId,
    accountId: account.id,
    categoryId: category.id,
    description: "Seguro 360",
    currency: "CLP",
    direction: "debit",
    transactionDate: new Date("2026-12-02"),
  }
  await prisma.transaction.create({
    data: {
      ...common,
      ...december,
      amount: 10000,
      origin: "system",
      status: "pending",
    },
  })
  const notice = await prisma.transaction.create({
    data: {
      ...common,
      amount: 11000,
      origin: "email",
      status: "confirmed",
      externalId: "seguro-qa",
    },
  })
  const { reconcileInput: correctedCharge } = await proponerConciliacion(
    deps,
    userId,
    account.id,
    {
      source: "Segunda cartola",
      snapshotAt: "2026-12-03T16:00:00Z",
      buckets: input.buckets,
      rows: [
        {
          date: "2026-12-02",
          description: "Cargo Seguro 360",
          amount: 10300,
          currency: "CLP",
          direction: "debit",
          kind: "purchase",
        },
      ],
    }
  )
  const next = new Date("2026-12-03T18:00:00Z")
  const review = reconciliationPreviewSchema.parse(
    await reconcileBankAccount(deps, userId, correctedCharge, undefined, next)
  )
  assert.equal(review.corrections[0].after.recurringTemplateId, template.id)
  assert.ok(review.previewToken)
  await reconcileBankAccount(
    deps,
    userId,
    correctedCharge,
    review.previewToken,
    next
  )
  const paid = await prisma.transaction.findMany({
    where: { userId, ...december },
  })
  assert.deepEqual(
    paid.map((t) => [t.id, t.externalId, Number(t.amount), t.status]),
    [[notice.id, notice.externalId, 10300, "confirmed"]]
  )
  assert.equal(
    (paid[0].reconciliation as { original: { amount: number } }).original
      .amount,
    11000
  )
  console.log(
    "Statement recurring: preview, payment, pending replacement, correction and retry OK"
  )

  // En enero la cartola trae el pago con otra glosa y sin identificador del correo.
  const { recurringTemplateRepository: recurring } =
    await import("../arch/v1/infrastructure/database/prisma/recurring.infrastructure.ts")
  const finance =
    await import("../arch/v1/infrastructure/database/prisma/finance.infrastructure.ts")
  const { listRecurringCandidates, getBudgetView, listRecurringView } =
    await import("../arch/v1/application/finance-use-cases/finance-read.ts")
  const { payRecurringPeriodWith } =
    await import("../arch/v1/application/finance-use-cases/recurring-use-cases.ts")
  const paymentDeps = {
    recurring,
    transactions: finance.transactionRepository,
    accounts: finance.accountRepository,
    categories: finance.categoryRepository,
    banks: finance.bankRepository,
    monthlyBudgets: finance.monthlyBudgetRepository,
    exchangeRates: { clpPerUsdAt: async () => null },
  }
  const january = new Date("2027-01-03T16:00:00Z")
  const transactionDate = new Date("2027-01-02")
  const policy = await recurring.findById(template.id)
  assert.ok(policy)
  await recurring.materializePeriod(policy, "2027-01", transactionDate)
  const transfer = await prisma.transaction.create({
    data: {
      ...common,
      transactionDate,
      amount: 10200,
      origin: "statement",
      status: "confirmed",
      description: "TEF Aseguradora",
    },
  })
  const { items } = await listRecurringCandidates(
    paymentDeps,
    userId,
    template.id,
    {},
    january
  )
  assert.deepEqual(
    items.map((t) => [t.id, t.requiresConfirmation]),
    [[transfer.id, true]]
  )
  const choice = { id: template.id, transactionId: transfer.id }
  await assert.rejects(
    payRecurringPeriodWith(paymentDeps, userId, choice, january),
    { name: "InvalidRecurringTemplateError" }
  )
  // Una marca manual ya compensada no se puede consumir como si fuera una reserva vacía.
  await recurring.setPeriodPaid(template.id, "2027-01", true)
  const manual = await recurring.findPeriodTransaction(template.id, "2027-01")
  assert.ok(manual?.isManual)
  const refund = await prisma.transaction.create({
    data: {
      ...common,
      transactionDate,
      amount: 4000,
      direction: "credit",
      origin: "statement",
      status: "confirmed",
      creditKind: "reimbursement",
    },
  })
  const link = await prisma.expenseReimbursement.create({
    data: {
      userId,
      expenseId: manual.id,
      creditId: refund.id,
      amount: 4000,
      budgetEffects: {
        create: {
          mode: "calendar",
          year: 2027,
          month: 1,
          categoryId: category.id,
          treatment: "automatic",
        },
      },
    },
    include: { budgetEffects: true },
  })
  await assert.rejects(
    payRecurringPeriodWith(
      paymentDeps,
      userId,
      { ...choice, confirmDifferentDescription: true },
      january
    ),
    /reembolso/
  )
  assert.equal(
    await recurring.attachImportedMovement(transfer.id, policy, "2027-01"),
    false
  )
  assert.deepEqual(
    await prisma.expenseReimbursement.findUnique({
      where: { id: link.id },
      include: { budgetEffects: true },
    }),
    link
  )
  assert.equal(
    (await recurring.findPeriodTransaction(template.id, "2027-01"))?.id,
    manual.id
  )
  assert.equal(
    (await prisma.transaction.findUniqueOrThrow({ where: { id: transfer.id } }))
      .recurringTemplateId,
    null
  )
  await prisma.expenseReimbursement.delete({ where: { id: link.id } })
  await recurring.setPeriodPaid(template.id, "2027-01", false)
  const januaryBudget = () =>
    getBudgetView(paymentDeps, userId, 2027, 1, { today: "2027-01-03" })
  const beforeLink = await januaryBudget()
  assert.equal(beforeLink.committed, 10000)
  assert.equal(beforeLink.spent, 10200)
  await payRecurringPeriodWith(
    paymentDeps,
    userId,
    { ...choice, confirmDifferentDescription: true },
    january
  )
  const afterLink = await januaryBudget()
  assert.equal(afterLink.committed, 0)
  assert.equal(afterLink.spent, 10200)
  const linked = await recurring.findPeriodTransaction(template.id, "2027-01")
  assert.equal(linked?.id, transfer.id)
  assert.equal(linked?.description, transfer.description)
  assert.equal(linked?.recurringMatchConfirmed, true)
  // Ninguna de las dos escrituras puede apropiarse del pago que ya ganó la otra.
  assert.equal(
    await installmentPlanRepository.adoptTransaction(
      domain,
      loan.items[2].id,
      transfer.id
    ),
    false
  )
  assert.equal(
    await recurring.attachImportedMovement(payments[0].id, policy, "2027-02"),
    false
  )
  // El cargo pasó a una cuota entre la lectura y la creación de la recurrente.
  await assert.rejects(
    recurring.create(policy, { id: payments[0].id, periodKey: "2026-09" }),
    { name: "InvalidRecurringTemplateError" }
  )
  assert.deepEqual((await recurring.listByUser(userId)).map(t => t.id), [template.id])
  const [view] = await listRecurringView(paymentDeps, userId, january)
  assert.ok(view.currentPeriodPaid && !view.possiblePayment)
  console.log(
    "Pago con otra glosa: confirmación, identidad, gasto único y lectura posterior OK"
  )

  // Al pasar el seguro a anual, noviembre sigue siendo el mismo vencimiento.
  const insurance = await prisma.category.create({
    data: { userId, name: "Seguros", type: "expense" },
  })
  const due = new Date("2027-11-02")
  const initial = await recurring.materializePeriod(policy, "2027-11", due)
  const checking = await prisma.financialAccount.create({
    data: { userId, bankId: bank.id, name: "Cuenta del seguro", accountType: "checking", currency: "CLP", balance: 0 },
  })
  const annual = await recurring.update({
    ...policy, periodicity: "yearly", categoryId: insurance.id,
    accountId: checking.id, baseAmount: Money.of(120000, "CLP"),
  })
  const november = () => getBudgetView(paymentDeps, userId, 2027, 11, { today: "2027-11-01" })
  for (let attempt = 0; attempt < 2; attempt++) {
    const view = await november()
    assert.equal(view.categories.find(c => c.id === insurance.id)?.committed, 120000)
    assert.deepEqual(await recurring.materializePeriod(annual, "2027", due), {
      transactionId: initial.transactionId, created: false,
    })
  }
  await recurring.setPeriodPaid(template.id, "2027", true)
  const annualPayment = await prisma.transaction.findUniqueOrThrow({ where: { id: initial.transactionId } })
  assert.equal(annualPayment.accountId, checking.id)
  assert.equal(annualPayment.amount.toNumber(), 120000)
  assert.equal(annualPayment.status, "confirmed")
  assert.equal((await recurring.findPeriodTransaction(template.id, "2027-01"))?.categoryId, category.id)
  assert.equal(await recurring.findPeriodTransaction(template.id, "2027-11"), null)
  console.log("Cambio de frecuencia y categoría conserva el pendiente y el pago anterior OK")
} finally {
  await prisma.bankReconciliation.deleteMany({ where: { userId } })
  await prisma.bank.deleteMany({ where: { userId } })
  await prisma.category.deleteMany({ where: { userId } })
  await prisma.$disconnect()
}
