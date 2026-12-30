import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import type { PluginToolName } from "../lib/schemas/plugin.ts"

const db = new URL(process.env.DATABASE_URL ?? "http://missing")
assert.ok(["localhost", "127.0.0.1"].includes(db.hostname) && db.pathname === "/card_correction_test", "usa la base local aislada")
assert.equal(process.env.RAILWAY_ENVIRONMENT_NAME, "lucaplan-pr-1")
const origin = "https://demo.example.com"
Object.assign(process.env, {
  BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "solo-pruebas-locales-".repeat(3), RAILWAY_PUBLIC_DOMAIN: "demo.example.com",
})
const { conectarAsistente } = await import("./mcp-oauth.ts")
const { handlePluginMcp } = await import("../arch/v1/infrastructure/plugin/mcp-handler.ts")
const { prisma } = await import("../arch/v1/infrastructure/database/prisma/client.ts")
const { getBudgetView } = await import("../arch/v1/application/finance-use-cases/finance-read.ts")
const { currentBudgetPeriod, scopeBudgetPeriod } = await import("../arch/v1/application/finance-use-cases/budget-period-use-cases.ts")
const { financeDeps } = await import("../arch/v1/presentation/finance/finance-http.ts")

const { userId } = await prisma.user.findUniqueOrThrow({ where: { email: "demo@lucaplan.cl" } }).then((u) => ({ userId: u.id }))
const dia = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
const [AVISO, CARTOLA] = [dia(3), dia(2)]
const clientes: string[] = []
const bank = await prisma.bank.create({ data: { userId, name: "Banco de la prueba", provider: "bancochile" } })
const ingreso = await prisma.category.create({ data: { userId, name: `Sueldo de prueba ${randomUUID()}`, type: "income" } })
const gasto = await prisma.category.create({ data: { userId, name: `Compras de prueba ${randomUUID()}`, type: "expense" } })
try {
  const account = await prisma.financialAccount.create({
    data: {
      userId, bankId: bank.id, name: "Corriente de prueba", accountType: "checking", currency: "CLP", provider: "bancochile", balance: 30000,
      buckets: { create: [
        { userId, kind: "cash", currency: "CLP", available: 30000 },
        { userId, kind: "overdraft", currency: "CLP", limitAmount: 1000000, used: 500000, available: 500000 },
      ] },
    },
    include: { buckets: true },
  })
  const cash = account.buckets.find((b) => b.kind === "cash")!.id
  const compra = await prisma.transaction.create({ data: {
    userId, accountId: account.id, bucketId: cash, categoryId: gasto.id, transactionDate: new Date(AVISO), description: "Transferencia a Bruna Prueba",
    amount: 11000, currency: "CLP", direction: "debit", status: "confirmed", origin: "email", externalId: `email:${randomUUID()}`, bankReceivedAt: new Date(`${AVISO}T15:00:00Z`),
  } })

  const { client_id, token } = await conectarAsistente(origin, "demo@lucaplan.cl", "openid offline_access finance:read finance:write")
  clientes.push(client_id)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const llamar = async (name: PluginToolName, args: object): Promise<{ error?: string; r?: any }> => {
    const response = await handlePluginMcp(new Request(`${origin}/api/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }))
    const { result } = await response.json()
    return result.isError ? { error: result.content[0].text } : { r: result.structuredContent.result }
  }
  const ok = async (name: PluginToolName, args: object = {}) => {
    const { error, r } = await llamar(name, args)
    assert.equal(error, undefined, `${name}: ${error}`)
    return r
  }
  const escribir = (name: PluginToolName, args: object) => ok(name, { ...args, operationId: randomUUID() })

  for (const [amount, description] of [[7000, "Transferencia de Bruna uno"], [4000, "Transferencia de Bruna dos"]] as const)
    await escribir("lucaplan_registrar_reembolso", { expenseId: compra.id, accountId: account.id, date: AVISO, amount, description, evidence: "Comprobante ficticio" })
  const fondo = { accountId: account.id, currency: "CLP", party: "Ana Prueba", purpose: "Custodia", evidence: "Comprobante ficticio" }
  await escribir("lucaplan_registrar_fondo_terceros", { ...fondo, date: AVISO, amount: 4000000, description: "Traspaso de Ana Prueba" })
  await escribir("lucaplan_registrar_fondo_terceros", { ...fondo, date: CARTOLA, amount: 1000000, description: "Abono adicional de Ana Prueba" })

  const fila = (amount: number, direction: string, kind: string, description: string) => ({ date: CARTOLA, description, amount, currency: "CLP", direction, kind })
  const documento = {
    source: "cartola:ficticia", snapshotAt: new Date(Date.parse(`${CARTOLA}T15:00:00Z`)).toISOString(),
    buckets: [
      { kind: "cash", currency: "CLP", limit: 0, used: 0, available: 6500000 },
      { kind: "overdraft", currency: "CLP", limit: 1000000, used: 0, available: 1000000 },
    ],
    rows: [
      fila(1000000, "credit", "transfer", "Traspaso De:Ana M Prueba Lopez"), fila(1805000, "credit", "income", "Traspaso De:Empresa Ficticia"),
      fila(500000, "debit", "overdraft_payment", "Pago Linea De Cred:0001"), fila(4000000, "credit", "transfer", "Traspaso De:Ana M Prueba Lopez"),
      fila(165000, "credit", "transfer", "Traspaso De:Ana M Prueba Lopez"), fila(7000, "credit", "transfer", "Traspaso De:Bruna Prueba"),
      fila(4000, "credit", "transfer", "Traspaso De:Bruna Prueba"), fila(11000, "debit", "purchase", "Traspaso A:Bruna Prueba"),
    ],
  }
  const foto = async () => JSON.stringify(await Promise.all([
    prisma.transaction.findMany({ where: { accountId: account.id }, orderBy: { id: "asc" } }),
    prisma.balanceBucket.findMany({ where: { accountId: account.id }, orderBy: { id: "asc" } }),
    prisma.expenseReimbursement.findMany({ where: { expenseId: compra.id }, include: { budgetEffects: true }, orderBy: { id: "asc" } }),
    prisma.thirdPartyEntry.findMany({ where: { accountId: account.id }, orderBy: { id: "asc" } }),
  ]))
  const antes = await foto()
  const plan = async () => Promise.all((["calendar", "card_cycle"] as const).map(async (mode) => {
    const deps = await scopeBudgetPeriod(financeDeps, userId, mode)
    const { year, month } = await currentBudgetPeriod(deps, userId, CARTOLA)
    const view = await getBudgetView(deps, userId, year, month)
    return { recibido: view.incomeProgress!.received, compras: view.categories.find((c) => c.id === gasto.id)!.used, gastado: view.spent }
  }))
  const planAntes = await plan()

  const propuesta = await ok("lucaplan_proponer_conciliacion", { accountId: account.id, document: documento })
  const lote = propuesta.reconcileInput
  for (const duda of propuesta.ambiguous) {
    const row = documento.rows[duda.rowIndex]
    const existente = duda.candidates.find((c: { amount: number }) => c.amount === row.amount)
    if (existente) {
      lote.corrections.push({ transactionId: existente.id, date: row.date, description: existente.description, amount: row.amount, currency: "CLP", categoryId: existente.categoryId, evidence: "Fila de la cartola" })
      lote.excludedSameDayIds = lote.excludedSameDayIds?.filter((id: string) => id !== existente.id)
      lote.includedSameDayIds.push(existente.id)
    } else lote.additions.push({ ...duda.transferOptions.income, categoryId: ingreso.id })
  }
  lote.includedSameDayIds = [...new Set(lote.includedSameDayIds)]
  if (!lote.excludedSameDayIds?.length) delete lote.excludedSameDayIds
  const previa = await ok("lucaplan_previsualizar_conciliacion", lote)
  assert.deepEqual([previa.dryRun, previa.additions.length, previa.corrections.length, previa.replayedIds.length], [true, 3, 5, 0])
  assert.equal(await foto(), antes, "previsualizar no guarda nada")

  const aplicar = { ...lote, previewToken: previa.previewToken, operationId: randomUUID() }
  await prisma.$executeRawUnsafe(`ALTER TABLE bank_reconciliation ADD CONSTRAINT falla_de_prueba CHECK (false) NOT VALID`)
  try {
    const { error } = await llamar("lucaplan_aplicar_conciliacion", aplicar)
    assert.match(error!, /^Rechazado sin cambios: No se guardó nada en este intento/, "una falla al final se informa como no guardada")
    assert.doesNotMatch(error!, /incierto|prisma|constraint/i)
  } finally {
    await prisma.$executeRawUnsafe(`ALTER TABLE bank_reconciliation DROP CONSTRAINT falla_de_prueba`)
  }
  assert.equal(await foto(), antes, "la falla no deja nada a medias")
  assert.equal(await ok("lucaplan_ver_operacion", { operationId: aplicar.operationId }), null, "la clave queda libre")

  const { year, month } = { year: Number(AVISO.slice(0, 4)) - 1, month: Number(AVISO.slice(5, 7)) }
  const [efecto] = await prisma.reimbursementBudgetEffect.findMany({ where: { reimbursement: { expenseId: compra.id } } })
  const clave = { reimbursementId_mode: { reimbursementId: efecto.reimbursementId, mode: efecto.mode } }
  await prisma.reimbursementBudgetEffect.update({ where: clave, data: { treatment: "manual", year, month } })
  assert.match((await llamar("lucaplan_previsualizar_conciliacion", lote)).error!, /ajustado a mano/, "lo que no se puede mover se avisa al previsualizar")
  await prisma.reimbursementBudgetEffect.update({ where: clave, data: { treatment: efecto.treatment, year: efecto.year, month: efecto.month } })
  assert.equal(await foto(), antes)

  const aplicada = await ok("lucaplan_aplicar_conciliacion", aplicar)
  assert.equal(aplicada.addedIds.length, 3)
  assert.equal((await ok("lucaplan_ver_operacion", { operationId: aplicar.operationId })).status, "completed")
  const despues = await foto()
  assert.deepEqual(await ok("lucaplan_aplicar_conciliacion", aplicar), aplicada, "la misma operación devuelve su recibo")
  assert.deepEqual(await ok("lucaplan_aplicar_conciliacion", { ...aplicar, operationId: randomUUID() }), aplicada, "el mismo token con otra clave no aplica de nuevo")
  assert.equal(await foto(), despues, "repetir no cambia nada")
  assert.match((await llamar("lucaplan_aplicar_conciliacion", { ...aplicar, source: "otra", operationId: randomUUID() })).error!, /^Rechazado sin cambios/)

  const movimientos = await prisma.transaction.findMany({ where: { accountId: account.id } })
  assert.equal(movimientos.length, 8, "cinco existentes y tres altas")
  assert.ok(movimientos.every((m) => m.transactionDate.toISOString().startsWith(CARTOLA)))
  assert.deepEqual(movimientos.filter((m) => m.internalKind === "third_party").map((m) => [Number(m.amount), m.origin, m.creditKind]).sort(), [[1000000, "statement", null], [4000000, "statement", null]])
  assert.deepEqual(movimientos.filter((m) => m.internalKind === "overdraft_payment").map((m) => Number(m.amount)), [500000])
  const vinculos = await prisma.expenseReimbursement.findMany({ where: { expenseId: compra.id }, include: { budgetEffects: true, credit: true } })
  assert.deepEqual(vinculos.map((v) => [Number(v.amount), v.credit.creditKind]).sort(), [[4000, "reimbursement"], [7000, "reimbursement"]])
  const deps = await scopeBudgetPeriod(financeDeps, userId)
  const periodo = await currentBudgetPeriod(deps, userId, CARTOLA)
  assert.ok(vinculos.every((v) => v.budgetEffects.length === 1 && v.budgetEffects[0].year === periodo.year && v.budgetEffects[0].month === periodo.month), "el efecto del reembolso sigue a su gasto")
  const fondos = (await ok("lucaplan_listar_fondos_terceros")).accounts.find((a: { accountId: string }) => a.accountId === account.id)
  assert.deepEqual([fondos.inBank, fondos.unreflected, fondos.reserved, fondos.ownCash, fondos.overdraftUsed], [6500000, 0, 5000000, 1500000, 0])
  const planDespues = await plan()
  assert.deepEqual(planDespues.map((p, i) => p.recibido - planAntes[i].recibido), [1970000, 1970000], "solo entran el sueldo y el otro ingreso, no los $5.000.000 ajenos")
  assert.deepEqual(planDespues.map((p) => p.compras), [0, 0], "el gasto reembolsado sigue neto en cero")
  const segunda = await prisma.financialAccount.create({
    data: {
      userId, bankId: bank.id, name: "Cruce de período", accountType: "checking", currency: "CLP", provider: "bancochile", balance: 0,
      buckets: { create: { userId, kind: "cash", currency: "CLP", available: 0 } },
    },
    include: { buckets: true },
  })
  const viejo = await prisma.transaction.create({ data: {
    userId, accountId: segunda.id, bucketId: segunda.buckets[0].id, categoryId: gasto.id, transactionDate: new Date("2026-10-31"), description: "Compra de fin de mes",
    amount: 11000, currency: "CLP", direction: "debit", status: "confirmed", origin: "email", externalId: `email:${randomUUID()}`, bankReceivedAt: new Date("2026-10-31T15:00:00Z"),
  } })
  const { reimbursementId } = await escribir("lucaplan_registrar_reembolso", { expenseId: viejo.id, accountId: segunda.id, date: "2026-10-31", amount: 7000, description: "Devolución de fin de mes", evidence: "Comprobante ficticio" })
  const modos = [["calendar", 2026, 10], ["card_cycle", 2026, 11]] as const
  await prisma.reimbursementBudgetEffect.deleteMany({ where: { reimbursementId } })
  await prisma.reimbursementBudgetEffect.createMany({ data: modos.map(([mode, year, month]) => ({ reimbursementId, mode, year, month, categoryId: gasto.id, treatment: "automatic" })) })
  const otra = await prisma.category.create({ data: { userId, name: `Otra de prueba ${randomUUID()}`, type: "expense" } })
  const mover = (categoryId: string | null) => ({
    accountId: segunda.id, snapshotAt: "2026-11-30T15:00:00Z", source: "cartola:ficticia", includedSameDayIds: [], retentions: [], additions: [],
    buckets: [{ kind: "cash", currency: "CLP", limit: 0, used: 0, available: 5000 }],
    corrections: [{ transactionId: viejo.id, date: "2026-11-30", description: "Compra de fin de mes", amount: 11000, currency: "CLP", categoryId, evidence: "Fila de la cartola" }],
  })
  assert.match((await llamar("lucaplan_previsualizar_conciliacion", mover(null))).error!, /categoría de gasto activa/, "la previsualización avisa lo que la base rechazaría")
  await prisma.category.update({ where: { id: otra.id }, data: { isActive: false } })
  assert.match((await llamar("lucaplan_previsualizar_conciliacion", mover(otra.id))).error!, /categoría de gasto activa/)
  await prisma.category.update({ where: { id: otra.id }, data: { isActive: true } })
  const { previewToken } = await ok("lucaplan_previsualizar_conciliacion", mover(otra.id))
  await escribir("lucaplan_aplicar_conciliacion", { ...mover(otra.id), previewToken })
  const efectos = await prisma.reimbursementBudgetEffect.findMany({ where: { reimbursementId }, orderBy: { mode: "asc" } })
  assert.deepEqual(efectos.map((e) => [e.mode, e.year, e.month, e.categoryId]), [["calendar", 2026, 11, otra.id], ["card_cycle", 2026, 12, otra.id]], "cruza de mes y de ciclo con su nueva categoría")
  await prisma.bank.update({ where: { id: bank.id }, data: { accounts: { delete: { id: segunda.id } } } })
  await prisma.category.delete({ where: { id: otra.id } })
  console.log("Conciliación por MCP con fondos y reembolsos vinculados OK")
} finally {
  await prisma.pluginOperation.deleteMany({ where: { clientId: { in: clientes } } })
  await prisma.oAuthClient.deleteMany({ where: { clientId: { in: clientes } } })
  await prisma.bank.delete({ where: { id: bank.id } })
  await prisma.category.deleteMany({ where: { id: { in: [ingreso.id, gasto.id] } } })
  await prisma.$disconnect()
}
