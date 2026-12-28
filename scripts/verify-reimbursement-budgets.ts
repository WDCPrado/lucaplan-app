// Real PostgreSQL integration. Explicit disposable local DB; never accepts DATABASE_URL.
import assert from "node:assert/strict"
const url = new URL(process.env.REIMBURSEMENT_TEST_DATABASE_URL ?? "http://missing")
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/reimbursement_test")
  throw new Error("REIMBURSEMENT_TEST_DATABASE_URL debe apuntar a la base local aislada reimbursement_test")
process.env.DATABASE_URL = url.toString()
const { prisma } = await import("../arch/v1/infrastructure/database/prisma/client.ts")
const { linkReimbursement, listReimbursementCandidates, normalizeManualReimbursements, registerReimbursement, reimbursementTransaction, unlinkReimbursement } = await import("../arch/v1/infrastructure/database/prisma/reimbursement.infrastructure.ts")
const { accountRepository, bankRepository, categoryRepository, monthlyBudgetRepository, transactionRepository } = await import("../arch/v1/infrastructure/database/prisma/finance.infrastructure.ts")
const { reimbursementReadRepository } = await import("../arch/v1/infrastructure/database/prisma/reimbursement-read.infrastructure.ts")
const { budgetPeriodRepository } = await import("../arch/v1/infrastructure/database/prisma/budget-period.infrastructure.ts")
const { getBudgetView, getCategoryDetail, getReimbursementLinks, listTransactions } = await import("../arch/v1/application/finance-use-cases/finance-read.ts")
const { Money } = await import("../arch/v1/domain/finance/money.ts")
const userId = `refund-test-${crypto.randomUUID()}`
const deps = { accounts: accountRepository, banks: bankRepository, categories: categoryRepository,
  monthlyBudgets: monthlyBudgetRepository, transactions: transactionRepository, reimbursements: reimbursementReadRepository,
  budgetPeriod: budgetPeriodRepository, exchangeRates: { clpPerUsdAt: async () => 950 } }
const view = (mode: "calendar" | "card_cycle", year = 2026, month = 11) => {
  const scoped = { ...deps, periodSettings: { mode, overrides: {} } }
  return getBudgetView(scoped, userId, year, month)
}
let bankId: string | undefined
try {
  assert.equal(await prisma.bank.count(), 0, "use a disposable empty database")
  await prisma.user.create({ data: { id: userId, name: "Refund QA", email: `${userId}@example.test` } }) // sus ajustes cuelgan de la cuenta
  const bank = await prisma.bank.create({ data: { userId, name: "Refund QA" } }); bankId = bank.id
  const account = await prisma.financialAccount.create({ data: { userId, bankId, name: "Demo", accountType: "checking", currency: "CLP", balance: 700000 } })
  const category = await prisma.category.create({ data: { userId, name: "Compras demo", type: "expense" } })
  const other = await prisma.category.create({ data: { userId, name: "Comida demo", type: "expense" } })
  const income = await prisma.category.create({ data: { userId, name: "Abono de terceros demo", type: "income" } })
  const movement = (id: string, amount: number, direction = "debit", categoryId: string | null = category.id, date = "2026-10-31") => prisma.transaction.create({ data: {
    id: `${userId}-${id}`, userId, accountId: account.id, categoryId, transactionDate: new Date(date), description: id,
    amount, currency: "CLP", direction, status: "confirmed",
    origin: "statement", creditKind: direction === "credit" ? "income" : null,
  } })
  for (const mode of ["calendar", "card_cycle"])
    await prisma.categoryLimit.create({ data: { categoryId: category.id, mode, year: 2026, month: 9, limitAmount: 100000 } })
  await prisma.categoryLimit.create({ data: { categoryId: category.id, mode: "card_cycle", year: 2026, month: 12, limitAmount: 90000 } })
  await prisma.monthlyBudget.create({ data: { userId, mode: "card_cycle", year: 2026, month: 9, globalLimit: 100000 } })
  await budgetPeriodRepository.setMode(userId, "card_cycle")
  const expense = await movement("expense", 60000)
  const credit = await movement("credit", 20000, "credit", income.id, "2026-11-01")
  const linkInput = { expenseId: expense.id, creditId: credit.id, amount: 20000 }
  const first = await linkReimbursement(userId, linkInput)
  assert.equal(first.created, true)
  assert.equal(first.netExpenseReduction, 20000)
  assert.equal(first.budgetAdjustment.applied, false)
  let budget = await view("card_cycle")
  assert.equal(budget.categories.find(c => c.id === category.id)?.limit, 100000)
  assert.equal(budget.spent, 40000)
  assert.equal(budget.categories.find(c => c.id === category.id)?.used, 40000)
  assert.equal(budget.categories.find(c => c.id === category.id)?.available, 60000)
  assert.equal(budget.reimbursementAdjustment, 0)
  assert.equal(budget.income, 0, "un abono vinculado como reembolso no es ingreso del plan (WDC-183)")
  assert.equal(budget.globalLimit, 100000)
  assert.equal(budget.remainingToAllocate, 0)
  assert.equal((await view("card_cycle", 2026, 12)).allocated, 90000)
  assert.equal((await view("card_cycle", 2027, 1)).allocated, 90000)
  assert.equal((await view("calendar", 2026, 10)).allocated, 100000)
  assert.equal((await view("calendar", 2026, 10)).spent, 40000, "el gasto también se netea en modo calendario")
  assert.equal((await view("calendar", 2026, 11)).income, 0, "el abono del mes siguiente no suma ingreso")
  assert.equal((await linkReimbursement(userId, linkInput)).created, false)
  await assert.rejects(linkReimbursement(userId, { ...linkInput, amount: 10000 }), /otro importe/)
  await assert.rejects(linkReimbursement("other-user", linkInput), /no pertenece/)
  assert.equal(await prisma.expenseReimbursement.count({ where: { userId } }), 1)
  assert.equal(Number((await prisma.transaction.findUniqueOrThrow({ where: { id: expense.id } })).amount), 60000)
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: credit.id } })).categoryId, income.id)
  assert.equal(Number((await prisma.financialAccount.findUniqueOrThrow({ where: { id: account.id } })).balance), 700000)

  // El abono figura al día siguiente, sin caja y con la categoría del ingreso original.
  const { bankReconciliationStore } = await import("../arch/v1/infrastructure/database/prisma/bank-reconciliation.infrastructure.ts")
  const { proponerConciliacion } = await import("../arch/v1/application/finance-use-cases/propose-reconciliation.ts")
  const { reconcileBankAccount } = await import("../arch/v1/application/finance-use-cases/bank-reconciliation.ts")
  const { firstDecisions, withDecisions } = await import("../components/finance/reconciliation/statement-decisions.ts")
  const { reconciliationPreviewSchema } = await import("../lib/schemas/bank-reconciliation.ts")
  await prisma.balanceBucket.create({ data: {
    userId, accountId: account.id, kind: "cash", currency: "CLP", limitAmount: 0, used: 0, available: 700000,
  } })
  const reconciliation = { bankReconciliation: bankReconciliationStore, installments: { listActiveByAccount: async () => [] } }
  const statement = await proponerConciliacion(reconciliation, userId, account.id, {
    snapshotAt: "2026-10-31T21:00:00Z", source: "Cartola demo",
    buckets: [{ kind: "cash", currency: "CLP", limit: 0, used: 0, available: 700000 }],
    rows: [
      { date: "2026-10-31", description: "expense", amount: 60000, currency: "CLP", direction: "debit", kind: "purchase" },
      { date: "2026-10-31", description: "Transferencia recibida", amount: 20000, currency: "CLP", direction: "credit", kind: "transfer" },
    ],
  })
  const now = new Date("2026-11-02T18:00:00Z")
  assert.equal(statement.ambiguous[0].candidates[0].id, credit.id)
  const choice = withDecisions(statement, { ...firstDecisions(statement), rows: { 1: credit.id } })
  const input = { ...choice, accountId: account.id }
  const statementPreview = reconciliationPreviewSchema.parse(await reconcileBankAccount(reconciliation, userId, input, undefined, now))
  assert.ok(statementPreview.previewToken)
  assert.equal(statementPreview.corrections[0].after.date, "2026-10-31")
  assert.deepEqual(statementPreview.additions, [])
  assert.equal(statementPreview.projectedBuckets[0].available, 700000)
  await reconcileBankAccount(reconciliation, userId, input, statementPreview.previewToken, now)
  assert.equal((await view("card_cycle")).spent, 40000)
  assert.equal((await view("card_cycle")).income, 0)
  assert.equal(await prisma.expenseReimbursement.count({ where: { userId, ...linkInput } }), 1)
  assert.equal(await prisma.transaction.count({ where: { userId } }), 2)

  // El reembolso no fija un mínimo al tope ni se suma al monto editado.
  await categoryRepository.setLimit({ categoryId: category.id, mode: "card_cycle", year: 2026, month: 11, limit: Money.of(10000, "CLP") })
  assert.equal((await view("card_cycle")).allocated, 10000)
  await categoryRepository.setLimit({ categoryId: category.id, mode: "card_cycle", year: 2026, month: 11, limit: Money.of(130000, "CLP") })
  assert.equal((await view("card_cycle")).allocated, 130000)
  assert.equal((await view("card_cycle", 2026, 12)).allocated, 90000)

  // El gasto neto y la marca automática siguen a la compra sin mover los topes.
  await transactionRepository.setCategory(expense.id, other.id)
  budget = await view("card_cycle")
  assert.equal(budget.categories.find(c => c.id === other.id)?.limit, 0)
  assert.equal(budget.categories.find(c => c.id === other.id)?.used, 40000)
  assert.equal(budget.categories.find(c => c.id === category.id)?.limit, 130000)
  assert.equal(budget.categories.find(c => c.id === category.id)?.used, 0)
  await assert.rejects(transactionRepository.setCategory(expense.id, null), /REIMBURSEMENT_PROTECTED/)
  await assert.rejects(prisma.transaction.update({ where: { id: expense.id }, data: { amount: 10000 } }), /REIMBURSEMENT_PROTECTED/)
  await assert.rejects(prisma.transaction.update({ where: { id: expense.id }, data: { transactionDate: new Date("2026-12-01") } }), /REIMBURSEMENT_PROTECTED/)
  await assert.rejects(categoryRepository.delete(other.id), /reembolsos presupuestados/)
  await assert.rejects(prisma.category.update({ where: { id: other.id }, data: { type: "income" } }), /REIMBURSEMENT_PROTECTED/)
  await transactionRepository.setCategory(expense.id, category.id)

  // New link retries with different operationIds still encounter the unique pair.
  const credit2 = await movement("credit2", 10000, "credit", income.id)
  const pair = { expenseId: expense.id, creditId: credit2.id, amount: 10000 }
  const racing = await Promise.all([linkReimbursement(userId, pair), linkReimbursement(userId, pair)])
  assert.equal(racing.filter(r => r.created).length, 1)
  assert.equal(racing[0].reimbursementId, racing[1].reimbursementId)
  budget = await view("card_cycle")
  assert.equal(budget.allocated, 130000)
  assert.equal(budget.spent, 30000, "los reintentos descuentan el segundo abono una sola vez")

  // One credit shared across expenses; concurrent capacity cannot be spent twice.
  const shared = await movement("shared", 10000, "credit", income.id)
  const secondExpense = await movement("second", 15000)
  const capacity = await Promise.allSettled([
    linkReimbursement(userId, { expenseId: expense.id, creditId: shared.id, amount: 7000 }),
    linkReimbursement(userId, { expenseId: secondExpense.id, creditId: shared.id, amount: 7000 }),
  ])
  assert.equal(capacity.filter(r => r.status === "fulfilled").length, 1)
  assert.equal(Number((await prisma.expenseReimbursement.aggregate({ where: { creditId: shared.id }, _sum: { amount: true } }))._sum.amount), 7000)
  assert.equal((await view("card_cycle")).income, 3000, "solo el saldo libre del abono parcial cuenta como ingreso")
  const winner = capacity[0].status === "fulfilled" ? secondExpense : expense
  await linkReimbursement(userId, { expenseId: winner.id, creditId: shared.id, amount: 3000 })
  assert.equal((await view("card_cycle")).income, 0)

  // No category/income category invalidates the whole operation. No orphan effect on rollback.
  const missing = await movement("missing", 2000, "debit", null)
  const freshCredit = await movement("fresh", 2000, "credit", income.id)
  await assert.rejects(linkReimbursement(userId, { expenseId: missing.id, creditId: freshCredit.id, amount: 2000 }), /categoría/)
  await prisma.transaction.update({ where: { id: missing.id }, data: { categoryId: income.id } })
  await assert.rejects(linkReimbursement(userId, { expenseId: missing.id, creditId: freshCredit.id, amount: 2000 }), /categoría/)
  const count = await prisma.reimbursementBudgetEffect.count()
  await assert.rejects(reimbursementTransaction(async db => {
    const r = await db.expenseReimbursement.create({ data: { userId, expenseId: missing.id, creditId: freshCredit.id, amount: 1000 } })
    await db.reimbursementBudgetEffect.create({ data: { reimbursementId: r.id, mode: "bad-mode", year: 2026, month: 11, categoryId: category.id, treatment: "automatic" } })
  }))
  assert.equal(await prisma.expenseReimbursement.count({ where: { expenseId: missing.id } }), 0)
  assert.equal(await prisma.reimbursementBudgetEffect.count(), count)

  // Explicit historical manual normalization is previewable and idempotent, never raises limits.
  const oldExpense = await movement("legacy-expense", 10000)
  const oldCredit = await movement("legacy-credit", 5000, "credit", income.id)
  const unlinked = await view("card_cycle")
  const old = await prisma.expenseReimbursement.create({ data: { userId, expenseId: oldExpense.id, creditId: oldCredit.id, amount: 5000 } })
  const before = await view("card_cycle")
  assert.equal(before.spent, unlinked.spent - 5000)
  assert.equal(before.income, unlinked.income - 5000)
  const normalize = { userId, reimbursementIds: [old.id], mode: "card_cycle" as const }
  const preview = await normalizeManualReimbursements(normalize)
  assert.equal(preview.applied, false)
  assert.equal(await prisma.reimbursementBudgetEffect.count({ where: { reimbursementId: old.id } }), 0)
  await normalizeManualReimbursements({ ...normalize, apply: true })
  assert.equal((await view("card_cycle")).allocated, before.allocated)
  assert.equal((await view("card_cycle")).spent, before.spent, "la marca manual conserva el gasto neto")
  assert.equal((await normalizeManualReimbursements({ ...normalize, apply: true })).changes[0].alreadyNormalized, true)
  assert.equal((await linkReimbursement(userId, { expenseId: oldExpense.id, creditId: oldCredit.id, amount: 5000 })).created, false)
  await assert.rejects(normalizeManualReimbursements({ ...normalize, reimbursementIds: [first.reimbursementId], apply: true }), /automático/)
  await assert.rejects(transactionRepository.setCategory(oldExpense.id, other.id), /ajuste manual/)

  // Al borrar un vínculo o su abono se recupera solo el gasto correspondiente.
  const beforeDeletion = await view("card_cycle")
  await prisma.expenseReimbursement.delete({ where: { id: first.reimbursementId } })
  budget = await view("card_cycle")
  assert.equal(budget.allocated, beforeDeletion.allocated)
  assert.equal(budget.spent, beforeDeletion.spent + 20000)
  await prisma.transaction.delete({ where: { id: credit2.id } })
  budget = await view("card_cycle")
  assert.equal(budget.allocated, beforeDeletion.allocated)
  assert.equal(budget.spent, beforeDeletion.spent + 30000)

  // Calendar uses the purchase month even when reimbursement arrives much later.
  await budgetPeriodRepository.setMode(userId, "calendar")
  const calendarExpense = await movement("calendar-expense", 8000, "debit", category.id, "2026-12-31")
  const laterCredit = await movement("later-credit", 4000, "credit", income.id, "2027-02-01")
  const calendarLink = await linkReimbursement(userId, { expenseId: calendarExpense.id, creditId: laterCredit.id, amount: 4000 })
  const calendarEffect = await prisma.reimbursementBudgetEffect.findUniqueOrThrow({ where: {
    reimbursementId_mode: { reimbursementId: calendarLink.reimbursementId, mode: "calendar" },
  } })
  assert.deepEqual([calendarEffect.year, calendarEffect.month], [2026, 12])
  budget = await view("calendar", 2026, 12)
  assert.equal(budget.allocated, 100000)
  assert.equal(budget.spent, 4000)
  assert.equal((await view("calendar", 2027, 1)).allocated, 100000)
  assert.equal((await view("calendar", 2027, 2)).income, 0)
  await budgetPeriodRepository.setMode(userId, "card_cycle")
  await budgetPeriodRepository.setClosing(userId, 2026, 12, "2026-12-18")
  const cycleExpense = await movement("year-rollover", 1000, "debit", category.id, "2026-12-19")
  const cycleCredit = await movement("cycle-credit", 1000, "credit", income.id, "2027-01-02")
  const cycleLink = await linkReimbursement(userId, { expenseId: cycleExpense.id, creditId: cycleCredit.id, amount: 1000 })
  const cycleEffect = await prisma.reimbursementBudgetEffect.findUniqueOrThrow({ where: {
    reimbursementId_mode: { reimbursementId: cycleLink.reimbursementId, mode: "card_cycle" },
  } })
  assert.deepEqual([cycleEffect.year, cycleEffect.month], [2027, 1])
  await budgetPeriodRepository.setClosing(userId, 2026, 12, null)
  await prisma.transaction.delete({ where: { id: cycleExpense.id } })
  assert.equal(await prisma.reimbursementBudgetEffect.count({ where: { reimbursementId: cycleLink.reimbursementId } }), 0)

  // WDC-184: gastos que un abono puede devolver, y deshacer el vínculo desde la app.
  const refundExpense = await movement("refund-expense", 12000, "debit", category.id, "2026-11-20")
  const refundCredit = await movement("refund-credit", 12000, "credit", income.id, "2026-11-25")
  const tooOld = await movement("too-old", 12000, "debit", category.id, "2026-07-01")
  const tooLate = await movement("too-late", 12000, "debit", category.id, "2026-12-03")
  const noCategory = await movement("no-category", 12000, "debit", null, "2026-11-20")
  const found = await listReimbursementCandidates(userId, refundCredit.id)
  assert.equal(found.free, 12000)
  assert.equal(found.candidates[0].id, refundExpense.id, "el de saldo libre igual al abono va primero")
  assert.deepEqual(found.candidates[0], { id: refundExpense.id, date: "2026-11-20", description: "refund-expense",
    amount: 12000, currency: "CLP", free: 12000, categoryName: "Compras demo" })
  const foundIds = found.candidates.map(c => c.id)
  for (const out of [tooOld, tooLate, noCategory, missing, refundCredit])
    assert.ok(!foundIds.includes(out.id), `${out.description} no es candidato`)
  assert.ok(found.candidates.every(c => c.free > 0))
  await assert.rejects(listReimbursementCandidates("other-user", refundCredit.id), /no pertenece/)
  assert.equal((await listReimbursementCandidates(userId, refundExpense.id)).candidates[0].id, refundCredit.id,
    "desde el gasto se ofrecen los abonos, primero el que calza")
  const refundLink = await linkReimbursement(userId, { expenseId: refundExpense.id, creditId: refundCredit.id, amount: 12000 })
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: refundCredit.id } })).creditKind, "reimbursement")
  assert.deepEqual((await listReimbursementCandidates(userId, refundCredit.id)).candidates, [], "abono sin saldo libre")
  const withLink = await view("card_cycle")
  await assert.rejects(unlinkReimbursement("other-user", refundLink.reimbursementId), /no pertenece/)
  await assert.rejects(unlinkReimbursement(userId, refundLink.reimbursementId, tooOld.id), /no pertenece/, "el vínculo no toca ese movimiento")
  assert.equal(await prisma.expenseReimbursement.count({ where: { id: refundLink.reimbursementId } }), 1)
  assert.deepEqual(await unlinkReimbursement(userId, refundLink.reimbursementId, refundExpense.id),
    { reimbursementId: refundLink.reimbursementId, amount: 12000 })
  assert.equal(await prisma.expenseReimbursement.count({ where: { id: refundLink.reimbursementId } }), 0)
  assert.equal(await prisma.reimbursementBudgetEffect.count({ where: { reimbursementId: refundLink.reimbursementId } }), 0)
  budget = await view("card_cycle")
  assert.equal(budget.allocated, withLink.allocated)
  assert.equal(budget.spent, withLink.spent + 12000, "al desvincular se vuelve a contar el gasto entero")
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: refundCredit.id } })).creditKind, "income",
    "sin vínculos que lo cubran, el abono vuelve a ser ingreso")
  await assert.rejects(unlinkReimbursement(userId, refundLink.reimbursementId), /no pertenece/)
  // MCP: registrar un abono respaldado y asociarlo sin tocar la caja; luego conciliarlo una vez.
  const receiptExpense = await movement("receipt-expense", 41500, "debit", category.id, "2026-12-07")
  const registration = {
    expenseId: receiptExpense.id, accountId: account.id, date: "2026-12-08",
    amount: 25000, description: "Transferencia recibida", evidence: "Comprobante de prueba",
    reference: "demo-1",
  }
  const previous = await view("calendar", 2026, 12)
  const beforeAccount = await prisma.financialAccount.findUniqueOrThrow({ where: { id: account.id } })
  const beforeBuckets = await prisma.balanceBucket.findMany({ where: { accountId: account.id } })
  await assert.rejects(registerReimbursement(userId, { ...registration, amount: 50000 }), /excede/)
  await assert.rejects(registerReimbursement("other-user", registration), /no pertenece/)
  const { pluginFinanceExecutor } = await import("../arch/v1/infrastructure/plugin/finance-tools.ts")
  const registered = await pluginFinanceExecutor.execute(
    { userId, clientId: "receipt-test", scopes: ["finance:write"] },
    "lucaplan_registrar_reembolso", registration
  )
  assert.ok(registered && typeof registered === "object" && !Array.isArray(registered))
  assert.equal(typeof registered.creditId, "string")
  const receiptCreditId = registered.creditId as string
  assert.equal(registered.pendingStatement, true)
  assert.equal(registered.balanceUpdated, false)
  assert.equal((await registerReimbursement(userId, registration)).creditId, receiptCreditId)
  await assert.rejects(registerReimbursement(userId, { ...registration, reference: "demo-2" }), /mismo monto/)
  assert.equal(await prisma.transaction.count({ where: { accountId: account.id, origin: "receipt" } }), 1)
  assert.deepEqual(await prisma.balanceBucket.findMany({ where: { accountId: account.id } }), beforeBuckets)
  assert.deepEqual(await prisma.financialAccount.findUniqueOrThrow({ where: { id: account.id } }), beforeAccount)
  assert.equal((await view("calendar", 2026, 12)).spent, previous.spent - 25000)
  assert.equal((await view("calendar", 2026, 12)).income, previous.income)

  const receiptStatement = await proponerConciliacion(reconciliation, userId, account.id, {
    snapshotAt: "2026-12-08T21:00:00Z", source: "Cartola demo",
    buckets: [{ kind: "cash", currency: "CLP", limit: 0, used: 0, available: 725000 }],
    rows: [{ date: registration.date, description: "Abono transferencia", amount: 25000,
      currency: "CLP", direction: "credit", kind: "transfer" }],
  })
  assert.ok(receiptStatement.ambiguous[0].candidates.some(c => c.id === receiptCreditId))
  const receiptInput = { ...withDecisions(receiptStatement, { ...firstDecisions(receiptStatement),
    rows: { 0: receiptCreditId } }), accountId: account.id }
  assert.deepEqual(receiptInput.additions, [])
  assert.equal(receiptInput.corrections[0].transactionId, receiptCreditId)
  const receiptNow = new Date("2026-12-09T18:00:00Z")
  const receiptPreview = reconciliationPreviewSchema.parse(await reconcileBankAccount(reconciliation, userId, receiptInput, undefined, receiptNow))
  assert.ok(receiptPreview.previewToken)
  await reconcileBankAccount(reconciliation, userId, receiptInput, receiptPreview.previewToken, receiptNow)
  const settled = await prisma.transaction.findUniqueOrThrow({ where: { id: receiptCreditId } })
  assert.equal(settled.origin, "statement")
  assert.equal(settled.creditKind, "reimbursement")
  assert.equal(await prisma.expenseReimbursement.count({ where: { creditId: settled.id } }), 1)
  assert.equal((await view("calendar", 2026, 12)).spent, previous.spent - 25000)
  await budgetPeriodRepository.setMode(userId, "calendar")
  const rates = { clpPerUsdAt: async () => 950 }
  const noRates = { clpPerUsdAt: async () => null }
  const card = await prisma.financialAccount.create({ data: {
    userId, bankId, name: "Tarjeta demo", accountType: "credit_card", currency: "CLP", balance: 0, provider: "email" } })
  const usdWallet = await prisma.financialAccount.create({ data: {
    userId, bankId, name: "Dólares demo", accountType: "wallet", currency: "USD", balance: 0 } })
  const connected = await prisma.financialAccount.create({ data: {
    userId, bankId, name: "Corriente conectada demo", accountType: "checking", currency: "CLP", balance: 300000, provider: "email" } })
  await prisma.balanceBucket.create({ data: {
    userId, accountId: connected.id, kind: "cash", currency: "CLP", limitAmount: 0, used: 0, available: 300000 } })
  const usd = await prisma.category.create({ data: { userId, name: "Suscripciones demo", type: "expense" } })
  await prisma.categoryLimit.create({ data: { categoryId: usd.id, mode: "calendar", year: 2026, month: 9, limitAmount: 50000 } })
  const inAccount = (id: string, accountId: string, amount: number, currency: string, direction: string, date: string) =>
    prisma.transaction.create({ data: {
      id: `${userId}-${id}`, userId, accountId, categoryId: direction === "debit" ? usd.id : income.id,
      transactionDate: new Date(date), description: id, amount, currency, direction, status: "confirmed",
      origin: "statement", creditKind: direction === "credit" ? "income" : null } })
  const usdCategory = async (month: number) => {
    const plan = await view("calendar", 2026, month)
    const { used, available } = plan.categories.find(c => c.id === usd.id)!
    return { used, available, spent: plan.spent, income: plan.income }
  }

  const usdExpense = await inAccount("usd-expense", card.id, 10, "USD", "debit", "2026-10-20")
  const october = await usdCategory(10)
  const november = await usdCategory(11)
  assert.deepEqual([october.used, october.available], [9500, 40500])
  const crossReceipt = { expenseId: usdExpense.id, accountId: connected.id, date: "2026-11-05", amount: 9700,
    description: "Transferencia demo", evidence: "Comprobante demo", reference: "demo-usd-1" }
  await assert.rejects(registerReimbursement(userId, crossReceipt, noRates), /dólar observado/)
  await assert.rejects(registerReimbursement(userId, { ...crossReceipt, currency: "USD", amount: 10 }, rates), /no pertenece/)
  await assert.rejects(registerReimbursement(userId, { ...crossReceipt, amount: 10451 }, rates), /10 %/)
  assert.equal(await prisma.transaction.count({ where: { accountId: connected.id } }), 0, "un rechazo no deja el abono creado")
  const cross = await registerReimbursement(userId, crossReceipt, rates)
  assert.deepEqual([cross.coverage, cross.coveredExpense, cross.pendingExpense], ["total", 10, 0])
  assert.deepEqual(cross.conversion, { clpPerUsd: 950, date: "2026-10-20", expenseClp: 9500, creditClp: 9700, differenceClp: 200 })
  const repeated = await registerReimbursement(userId, crossReceipt, noRates)
  assert.deepEqual([repeated.created, repeated.creditId, repeated.conversion], [false, cross.creditId, cross.conversion])
  await assert.rejects(registerReimbursement(userId, { ...crossReceipt, reference: "demo-usd-2" }, rates), /mismo monto/)
  assert.deepEqual(await usdCategory(10), { ...october, used: 0, available: 50000, spent: october.spent - 9500 },
    "la categoría recupera lo consumido, sin sumar la diferencia")
  assert.deepEqual(await usdCategory(11), november, "el ciclo del abono no cambia de gasto ni de ingreso")
  const storedExpense = await prisma.transaction.findUniqueOrThrow({ where: { id: usdExpense.id } })
  const storedCredit = await prisma.transaction.findUniqueOrThrow({ where: { id: cross.creditId } })
  assert.deepEqual([Number(storedExpense.amount), storedExpense.currency], [10, "USD"])
  assert.deepEqual([Number(storedCredit.amount), storedCredit.currency], [9700, "CLP"])
  assert.equal(Number((await prisma.financialAccount.findUniqueOrThrow({ where: { id: connected.id } })).balance), 300000)
  const [shown] = (await reimbursementReadRepository.listLinksForTransaction(userId, usdExpense.id))
  assert.deepEqual([shown.amount, shown.creditAmount, shown.conversion], [10, 9700, { clpPerUsd: 950, date: "2026-10-20" }])

  const octoberDeps = { ...deps, periodSettings: { mode: "calendar" as const, overrides: {} } }
  const detail = await getCategoryDetail(octoberDeps, userId, usd.id, 2026, 10)
  assert.deepEqual([detail.used, detail.available], [0, 50000])
  for (const rows of [detail.transactions, await listTransactions(octoberDeps, userId, 2026, 10)]) {
    const row = rows.find(t => t.id === usdExpense.id)!
    assert.deepEqual([row.amount, row.currency, row.amountClp, row.remaining], [10, "USD", 9500, 50000],
      "la fila muestra el importe bruto y lo que queda usa el neto")
  }
  for (const id of [usdExpense.id, cross.creditId]) {
    const [link] = (await getReimbursementLinks(deps, userId, id)).links
    assert.deepEqual([link.amount, link.creditAmount, link.conversion], [10, 9700, {
      clpPerUsd: 950, date: "2026-10-20", expenseClp: 9500, creditClp: 9700, differenceClp: 200, expensePending: 0 }])
  }

  const crossStatement = await proponerConciliacion(reconciliation, userId, connected.id, {
    snapshotAt: "2026-11-06T21:00:00Z", source: "Cartola demo",
    buckets: [{ kind: "cash", currency: "CLP", limit: 0, used: 0, available: 309700 }],
    rows: [{ date: "2026-11-06", description: "Abono transferencia", amount: 9700, currency: "CLP", direction: "credit", kind: "transfer" }],
  })
  assert.ok(crossStatement.ambiguous[0].candidates.some(c => c.id === cross.creditId))
  const crossInput = { ...withDecisions(crossStatement, { ...firstDecisions(crossStatement), rows: { 0: cross.creditId } }), accountId: connected.id }
  const crossNow = new Date("2026-11-07T18:00:00Z")
  const crossPreview = reconciliationPreviewSchema.parse(await reconcileBankAccount(reconciliation, userId, crossInput, undefined, crossNow))
  await reconcileBankAccount(reconciliation, userId, crossInput, crossPreview.previewToken, crossNow)
  assert.equal(await prisma.transaction.count({ where: { accountId: connected.id } }), 1, "la cartola concilia el mismo abono")
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: cross.creditId } })).origin, "statement")
  assert.equal(Number((await prisma.balanceBucket.findFirstOrThrow({ where: { accountId: connected.id } })).available), 309700)
  assert.equal((await usdCategory(10)).used, 0)
  assert.deepEqual(await usdCategory(11), november)

  const partialExpense = await inAccount("usd-partial", card.id, 20, "USD", "debit", "2026-10-21")
  const partialCredit = await inAccount("clp-partial", account.id, 5000, "CLP", "credit", "2026-11-10")
  const restCredit = await inAccount("clp-rest", account.id, 40000, "CLP", "credit", "2026-11-12")
  const fromExpense = await listReimbursementCandidates(userId, partialExpense.id, rates)
  assert.deepEqual([fromExpense.free, fromExpense.currency], [20, "USD"])
  assert.deepEqual(fromExpense.candidates.find(c => c.id === partialCredit.id), {
    id: partialCredit.id, date: "2026-11-10", description: "clp-partial", amount: 5000, currency: "CLP",
    accountName: "Demo", rateDate: "2026-10-21", clpPerUsd: 950, free: 5000 })
  assert.ok(!fromExpense.candidates.some(c => c.id === cross.creditId), "un abono ya usado entero no se ofrece")
  const fromCredit = await listReimbursementCandidates(userId, partialCredit.id, rates)
  assert.ok(fromCredit.candidates.some(c => c.id === partialExpense.id && c.currency === "USD" && c.free === 20))
  await assert.rejects(listReimbursementCandidates("other-user", partialExpense.id, rates), /no pertenece/)
  const beforePartial = await usdCategory(10)
  const partialInput = { expenseId: partialExpense.id, creditId: partialCredit.id, amount: 5000 }
  await assert.rejects(linkReimbursement(userId, { ...partialInput, currency: "USD", amount: 5 }, rates), /está en CLP/)
  const crossRace = await Promise.all([linkReimbursement(userId, partialInput, rates), linkReimbursement(userId, partialInput, rates)])
  assert.equal(crossRace.filter(r => r.created).length, 1)
  assert.deepEqual([crossRace[0].coverage, crossRace[0].coveredExpense, crossRace[0].pendingExpense], ["partial", 5.26, 14.74])
  assert.equal((await usdCategory(10)).used, beforePartial.used - 4997, "de US$20 quedan US$14,74")
  await assert.rejects(linkReimbursement(userId, { expenseId: partialExpense.id, creditId: restCredit.id, amount: 40000 }, rates), /10 %/)
  await linkReimbursement(userId, { expenseId: partialExpense.id, creditId: restCredit.id, amount: 14100,
    conversion: { clpPerUsd: 950.5, date: "2026-11-12" } }, noRates)
  assert.equal((await usdCategory(10)).used, beforePartial.used - 19000, "nunca se libera más de lo consumido")
  assert.equal((await usdCategory(11)).income, november.income + 25900, "solo lo no vinculado del abono sigue como ingreso")
  await assert.rejects(linkReimbursement(userId, { expenseId: partialExpense.id, creditId: restCredit.id, amount: 14100,
    conversion: { clpPerUsd: 900, date: "2026-11-12" } }, rates), /otra tasa/)
  await unlinkReimbursement(userId, crossRace[0].reimbursementId)
  assert.equal((await usdCategory(10)).used, beforePartial.used - 19000 + 4997)
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: partialCredit.id } })).creditKind, "income")

  const clpExpense = await inAccount("clp-expense", account.id, 9500, "CLP", "debit", "2026-10-22")
  const beforeUsdCredit = await usdCategory(10)
  const dollars = await registerReimbursement(userId, { expenseId: clpExpense.id, accountId: usdWallet.id, date: "2026-11-15",
    amount: 5.5, currency: "USD", description: "Abono demo en dólares", evidence: "Comprobante demo" }, rates)
  assert.deepEqual([dollars.coverage, dollars.coveredExpense, dollars.creditCurrency], ["partial", 5225, "USD"])
  assert.equal((await usdCategory(10)).used, beforeUsdCredit.used - 5225)
  console.log("Reimbursements: net budget, periods/modes, caps, retries, concurrency, rollback, legacy normalization and cascades OK")
} finally {
  await prisma.bankReconciliation.deleteMany({ where: { userId } })
  if (bankId) await prisma.bank.delete({ where: { id: bankId } })
  await prisma.category.deleteMany({ where: { userId } })
  await prisma.monthlyBudget.deleteMany({ where: { userId } })
  await prisma.$disconnect()
}
