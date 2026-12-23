// Verifica el MCP contra Postgres real exclusivamente en una base local aislada.
import assert from "node:assert/strict"
const url = new URL(process.env.PROJECTED_INSTALLMENT_TEST_DATABASE_URL ?? "http://missing")
if (!["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.pathname !== "/projected_installments_test") throw new Error("Usa la base local aislada projected_installments_test")
process.env.DATABASE_URL = url.toString()
const { prisma } = await import("../arch/v1/infrastructure/database/prisma/client.ts")
const { pluginFinanceExecutor } = await import("../arch/v1/infrastructure/plugin/finance-tools.ts")
const { pluginTools } = await import("../lib/schemas/plugin.ts")
const userId = `projected-test-${crypto.randomUUID()}`
const actor = { userId, clientId: "qa", scopes: ["finance:read", "finance:write"] }
try {
  const bank = await prisma.bank.create({ data: { userId, name: "Banco demo" } })
  const account = await prisma.financialAccount.create({ data: {
    userId, bankId: bank.id, name: "Tarjeta demo", accountType: "credit_card", currency: "CLP", balance: 0,
  } })
  const category = await prisma.category.create({ data: { userId, name: "Cuentas", type: "expense" } })
  const bucket = await prisma.balanceBucket.create({ data: {
    userId, accountId: account.id, kind: "credit_national", currency: "CLP", limitAmount: 500000, used: 0, available: 500000,
  } })
  const rec = await prisma.recurringTemplate.create({ data: {
    userId, accountId: account.id, categoryId: category.id, label: "Servicio demo", description: "SERVICIO",
    direction: "debit", baseAmount: 120000, currency: "CLP", dayOfMonth: 5, startDate: new Date("2029-01-05"),
  } })
  const pending = await prisma.transaction.create({ data: {
    userId, accountId: account.id, categoryId: category.id, description: "SERVICIO", amount: 120000, currency: "CLP",
    direction: "debit", status: "pending", origin: "system", recurringTemplateId: rec.id, periodKey: "2030-01", transactionDate: new Date("2030-01-05"),
  } })
  const input = pluginTools.lucaplan_crear_plan_cuotas.inputSchema.parse({
    kind: "card", projected: true, accountId: account.id, categoryId: category.id, description: "Servicio en cuotas demo",
    totalAmount: 120000, installmentsCount: 3, dayOfMonth: 20, startDate: "2030-01-20", tolerancePct: 0,
    recurringTemplateId: rec.id, recurringDate: "2030-01-05", operationId: "projection-qa",
  })
  await pluginFinanceExecutor.execute(actor, "lucaplan_crear_plan_cuotas", input)
  const plan = await prisma.installmentPlan.findFirstOrThrow({ where: { userId }, include: { items: true } })
  assert.equal(plan.projected, true)
  assert.equal(plan.sourceTransactionId, null)
  const view = await pluginFinanceExecutor.execute(actor, "lucaplan_ver_plan_cuotas", { planId: plan.id }) as { projected: boolean; outstanding: number; projectedOutstanding: number }
  assert.equal(view.projected, true)
  assert.equal(view.outstanding, 0)
  assert.equal(view.projectedOutstanding, 120000)
  assert.equal(await prisma.transaction.count({ where: { userId } }), 1, "la proyección no crea movimientos")
  const jan = await pluginFinanceExecutor.execute(actor, "lucaplan_planificar_periodo", { year: 2030, month: 1 }) as { budgetCLP: { committed: number }; byCurrency: {currency: string; installments: {pending: number}; recurringExpenses: {pending: number}}[] }
  const janClp = jan.byCurrency.find(c => c.currency === "CLP")
  assert.equal(janClp?.installments.pending, 40000)
  assert.equal(janClp?.recurringExpenses.pending, 0)
  assert.equal(jan.budgetCLP.committed, 40000)
  const before = await prisma.balanceBucket.findUniqueOrThrow({ where: { id: bucket.id } })
  assert.equal(Number(before.used), 0)
  // Simula la importación real de ese mismo cobro recurrente, no una transacción de proyección.
  await prisma.transaction.update({ where: { id: pending.id }, data: { status: "confirmed", origin: "email",
    amount: 126000, bucketId: bucket.id, externalId: `bank-${userId}` } })
  await prisma.balanceBucket.update({ where: { id: bucket.id }, data: { used: 126000, available: 374000 } })
  const beforeLink = await pluginFinanceExecutor.execute(actor, "lucaplan_planificar_periodo", { year: 2030, month: 1 }) as typeof jan
  assert.equal(beforeLink.budgetCLP.committed, 0, "el cargo real ya entró y la cuota proyectada no se duplica")
  const confirm = pluginTools.lucaplan_confirmar_plan_proyectado.inputSchema.parse({
    planId: plan.id, transactionId: pending.id, operationId: "confirm-qa",
  })
  await pluginFinanceExecutor.execute(actor, "lucaplan_confirmar_plan_proyectado", confirm)
  const linked = await prisma.installmentPlan.findUniqueOrThrow({ where: { id: plan.id }, include: { items: { orderBy: { index: "asc" } } } })
  assert.equal(linked.projected, false)
  assert.equal(linked.sourceTransactionId, pending.id)
  assert.deepEqual(linked.items.map(i => Number(i.amount)), [42000, 42000, 42000])
  const tx = await prisma.transaction.findUniqueOrThrow({ where: { id: pending.id } })
  assert.equal(tx.isInternal, true)
  assert.equal(tx.recurringTemplateId, rec.id)
  assert.equal(Number(tx.amount), 126000)
  assert.equal(await prisma.transaction.count({ where: { userId } }), 1)
  const after = await prisma.balanceBucket.findUniqueOrThrow({ where: { id: bucket.id } })
  assert.equal(Number(after.used), 126000, "el cupo no se vuelve a consumir")
  const feb = await pluginFinanceExecutor.execute(actor, "lucaplan_planificar_periodo", { year: 2030, month: 2 }) as typeof jan
  const febClp = feb.byCurrency.find(c => c.currency === "CLP")
  assert.equal(febClp?.recurringExpenses.pending, 120000)
  assert.equal(febClp?.installments.pending, 42000)
  await assert.rejects(pluginFinanceExecutor.execute(actor, "lucaplan_confirmar_plan_proyectado", confirm), /proyectada pendiente/)
  console.log("OK: MCP proyección, única reserva, vinculación, total real, cupo intacto y siguiente recurrente.")
} finally {
  await prisma.bank.deleteMany({ where: { userId } })
  await prisma.category.deleteMany({ where: { userId } })
  await prisma.$disconnect()
}
