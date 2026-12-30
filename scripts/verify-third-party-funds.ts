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
const { financeDeps } = await import("../arch/v1/presentation/finance/finance-http.ts")
const { currentBudgetPeriod, scopeBudgetPeriod } = await import("../arch/v1/application/finance-use-cases/budget-period-use-cases.ts")
const { getBudgetView } = await import("../arch/v1/application/finance-use-cases/finance-read.ts")
const { getPeriodPlan } = await import("../arch/v1/application/finance-use-cases/plan-period-use-case.ts")

const dia = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
const demo = await prisma.user.findUniqueOrThrow({ where: { email: "demo@lucaplan.cl" } })
const otra = await prisma.user.create({ data: { id: `otra-${randomUUID()}`, name: "Otra", email: "terceros-otra@example.test" } })

async function cuenta(userId: string, name: string, accountType = "checking", currency = "CLP", available = 0) {
  const bank = await prisma.bank.create({ data: { userId, name: `Banco ${name}`, provider: "bancochile" } })
  const account = await prisma.financialAccount.create({
    data: {
      userId, bankId: bank.id, name, accountType, currency, provider: "bancochile", balance: available,
      ...(accountType === "checking" && { buckets: { create: [
        { userId, kind: "cash", currency, available },
        { userId, kind: "overdraft", currency, limitAmount: 1000000, used: 0, available: 1000000 },
      ] } }),
    },
    include: { buckets: true },
  })
  return { ...account, bankId: bank.id, cash: account.buckets.find((b) => b.kind === "cash")?.id ?? null }
}
type Cuenta = Awaited<ReturnType<typeof cuenta>>
const movimiento = (c: Cuenta, direction: "credit" | "debit", amount: number, description: string, extra: object = {}) =>
  prisma.transaction.create({ data: {
    userId: c.userId, accountId: c.id, bucketId: c.cash, transactionDate: new Date(dia(3)), description, amount, currency: c.currency,
    direction, status: "confirmed", origin: direction === "debit" ? "email" : "statement", creditKind: direction === "credit" ? "income" : null, ...extra,
  } })
const saldo = (c: Cuenta, available: number) =>
  prisma.balanceBucket.update({ where: { id: c.cash! }, data: { available } })

const cuentas: Cuenta[] = []
const clientes: string[] = []
try {
  const principal = await cuenta(demo.id, "Custodia")
  const segunda = await cuenta(demo.id, "Segunda", "checking", "CLP", 500000)
  const dolares = await cuenta(demo.id, "Dólares prueba", "wallet", "USD", 300)
  const tarjeta = await cuenta(demo.id, "Tarjeta prueba", "credit_card")
  const ajena = await cuenta(otra.id, "Ajena", "checking", "CLP", 900000)
  cuentas.push(principal, segunda, dolares, tarjeta, ajena)

  const { client_id, token } = await conectarAsistente(origin, "demo@lucaplan.cl", "openid offline_access finance:read finance:write")
  const lectura = await conectarAsistente(origin, "demo@lucaplan.cl", "openid offline_access finance:read")
  clientes.push(client_id, lectura.client_id)
  const llamar = async (name: PluginToolName, args: object, bearer = token) => {
    const response = await handlePluginMcp(new Request(`${origin}/api/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }))
    assert.equal(response.status, 200)
    return (await response.json()).result
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ok = async (name: PluginToolName, args: object = {}): Promise<any> => {
    const result = await llamar(name, args)
    assert.ok(!result.isError, `${name}: ${result.content?.[0]?.text}`)
    return result.structuredContent.result
  }
  const escribir = (name: PluginToolName, args: object, operationId: string = randomUUID()) => ok(name, { ...args, operationId })
  const rechaza = async (name: PluginToolName, args: object, motivo: RegExp) => {
    const result = await llamar(name, { ...args, operationId: randomUUID() })
    assert.equal(result.isError, true, `${name} debía rechazar`)
    assert.match(result.content[0].text, motivo)
  }

  const plan = async () => {
    const out = []
    for (const mode of ["calendar", "card_cycle"] as const) {
      const deps = await scopeBudgetPeriod(financeDeps, demo.id, mode)
      const { year, month } = await currentBudgetPeriod(deps, demo.id, dia(3))
      const { positionToday, ...periodo } = await getPeriodPlan(deps, demo.id, year, month)
      const cupos = positionToday.map(({ cardDebt, cardAvailable, overdraftUsed, overdraftAvailable }) =>
        ({ cardDebt, cardAvailable, overdraftUsed, overdraftAvailable }))
      out.push({ mode, presupuesto: await getBudgetView(deps, demo.id, year, month), periodo, cupos })
    }
    return JSON.stringify(out)
  }
  const posicion = async (c: Cuenta) => {
    const { accounts } = await ok("lucaplan_listar_fondos_terceros")
    return accounts.find((a: { accountId: string }) => a.accountId === c.id)
  }
  const sinTerceros = await plan()

  const [abonoUno, abonoDos] = [
    await movimiento(principal, "credit", 4000000, "Transferencia de Ana Prueba"),
    await movimiento(principal, "credit", 1000000, "Transferencia de Beto Prueba"),
  ]
  await saldo(principal, 4700000)
  assert.notEqual(await plan(), sinTerceros, "antes de clasificar cuenta como ingreso")

  const pedido = { transactionId: abonoUno.id, party: "Ana Prueba", purpose: "Techo", evidence: "Comprobante ficticio" }
  const clave = randomUUID()
  const uno = await escribir("lucaplan_clasificar_fondo_terceros", pedido, clave)
  assert.deepEqual(await escribir("lucaplan_clasificar_fondo_terceros", pedido, clave), uno, "misma operationId, mismo recibo")
  assert.equal((await escribir("lucaplan_clasificar_fondo_terceros", pedido)).created, false, "otra operationId no duplica")
  const [dos, repetido] = await Promise.all([1, 2].map(() =>
    escribir("lucaplan_clasificar_fondo_terceros", { transactionId: abonoDos.id, party: "Beto Prueba", purpose: "Cuotas", evidence: "Acta ficticia" })))
  assert.equal(dos.fund.id, repetido.fund.id, "dos pedidos simultáneos dejan un solo fondo")
  assert.equal(await prisma.thirdPartyEntry.count({ where: { transactionId: abonoDos.id } }), 1)

  let actual = await posicion(principal)
  assert.deepEqual(
    [actual.bankBalance, actual.reserved, actual.ownCash, actual.shortfall, actual.overdraftUsed],
    [4700000, 5000000, -300000, 300000, 0]
  )
  assert.equal(await plan(), sinTerceros, "clasificados, ingresos, topes, ritmo, programa y cupos quedan igual en ambos modos")

  const devolucion = await movimiento(principal, "debit", 1500000, "Transferencia a Ana Prueba")
  await saldo(principal, 3200000)
  const devuelto = await escribir("lucaplan_devolver_fondo_terceros", { transactionId: devolucion.id, fundId: uno.fund.id, evidence: "Comprobante de devolución" })
  assert.deepEqual([devuelto.fund.outstanding, devuelto.fund.status], [2500000, "partial"])
  actual = await posicion(principal)
  assert.deepEqual([actual.bankBalance, actual.reserved, actual.ownCash], [3200000, 3500000, -300000], "saldo y obligación bajan igual")
  assert.equal(await plan(), sinTerceros, "la devolución no es gasto en ningún modo")

  const medidor = await ok("lucaplan_medidor_financiero", { year: Number(dia(3).slice(0, 4)), month: Number(dia(3).slice(5, 7)) })
  assert.equal(medidor.liquidity.cash - medidor.liquidity.thirdPartyFunds, medidor.liquidity.ownCash)

  const excesiva = await movimiento(principal, "debit", 2500001, "Transferencia a Ana excesiva")
  await rechaza("lucaplan_devolver_fondo_terceros", { transactionId: excesiva.id, fundId: uno.fund.id, evidence: "x" }, /supera lo que queda por devolver/)
  const deOtraCuenta = await movimiento(segunda, "debit", 1000, "Desde otra cuenta")
  await rechaza("lucaplan_devolver_fondo_terceros", { transactionId: deOtraCuenta.id, fundId: uno.fund.id, evidence: "x" }, /otra cuenta/)
  await rechaza("lucaplan_devolver_fondo_terceros", { transactionId: abonoUno.id, fundId: uno.fund.id, evidence: "x" }, /Es un abono/)
  await prisma.transaction.deleteMany({ where: { id: { in: [excesiva.id, deOtraCuenta.id] } } })

  const [cargoA, cargoB] = [
    await movimiento(principal, "debit", 2000000, "Devolución simultánea A"),
    await movimiento(principal, "debit", 2000000, "Devolución simultánea B"),
  ]
  const carrera = await Promise.all([cargoA, cargoB].map((t) =>
    llamar("lucaplan_devolver_fondo_terceros", { transactionId: t.id, fundId: uno.fund.id, evidence: "Carrera", operationId: randomUUID() })))
  assert.equal(carrera.filter((r) => r.isError).length, 1, "dos devoluciones a la vez no superan lo pendiente")
  const ganadora = carrera.find((r) => !r.isError)!.structuredContent.result
  await escribir("lucaplan_quitar_fondo_terceros", { entryId: ganadora.entryId, reason: "Prueba de carrera" })
  await prisma.transaction.deleteMany({ where: { id: { in: [cargoA.id, cargoB.id] } } })
  assert.equal(await plan(), sinTerceros)

  await rechaza("lucaplan_quitar_fondo_terceros", { entryId: uno.entryId, reason: "x" }, /Ya devolviste o usaste parte/)
  await rechaza("lucaplan_asignar_categoria", { transactionId: devolucion.id, categoryId: null }, /fondo de terceros/)
  await rechaza("lucaplan_eliminar_movimiento", { transactionId: abonoDos.id }, /fondo de terceros/)
  await rechaza("lucaplan_cambiar_tipo_abono", { transactionId: abonoDos.id, creditKind: "income" }, /./)
  await assert.rejects(prisma.transaction.update({ where: { id: abonoDos.id }, data: { amount: 1 } }), /THIRD_PARTY_PROTECTED/)
  await assert.rejects(prisma.transaction.delete({ where: { id: abonoDos.id } }), /third_party_entry_active_movement_check|constraint/i)

  const suyo = await movimiento(ajena, "credit", 900000, "Abono ajeno")
  await rechaza("lucaplan_clasificar_fondo_terceros", { ...pedido, transactionId: suyo.id }, /no existe o no pertenece/)
  await rechaza("lucaplan_registrar_fondo_terceros", {
    accountId: ajena.id, date: dia(1), amount: 1000, currency: "CLP", description: "x", party: "A", purpose: "B", evidence: "x",
  }, /no existe o no pertenece/)
  const deOtra = await prisma.thirdPartyFund.create({ data: { userId: otra.id, accountId: ajena.id, party: "Nadie", purpose: "Nada", currency: "CLP" } })
  assert.equal((await llamar("lucaplan_ver_fondo_terceros", { fundId: deOtra.id })).isError, true)
  await rechaza("lucaplan_clasificar_fondo_terceros", { ...pedido, transactionId: abonoDos.id, email: "otra@example.test" }, /Argumentos inválidos/)
  const sinPermiso = await llamar("lucaplan_clasificar_fondo_terceros", { ...pedido, operationId: randomUUID() }, lectura.token)
  assert.match(sinPermiso._meta["mcp/www_authenticate"][0], /insufficient_scope/)
  assert.ok(!(await llamar("lucaplan_listar_fondos_terceros", {}, lectura.token)).isError)
  assert.doesNotMatch(JSON.stringify(await ok("lucaplan_listar_fondos_terceros")), /Nadie|Ajena/)

  const registro = {
    accountId: principal.id, date: dia(2), amount: 640000, currency: "CLP", description: "Transferencia de Carla Prueba",
    party: "Carla Prueba", purpose: "Pasajes", evidence: "Comprobante ficticio 77", reference: "prueba:77",
  }
  const propiaAntes = (await posicion(principal)).ownCash
  const registrado = await escribir("lucaplan_registrar_fondo_terceros", registro)
  assert.equal((await escribir("lucaplan_registrar_fondo_terceros", registro)).created, false)
  await rechaza("lucaplan_registrar_fondo_terceros", { ...registro, amount: 640001 }, /ya está registrada con otros datos/)
  await rechaza("lucaplan_registrar_fondo_terceros", { ...registro, reference: "prueba:78" }, /mismo monto/)
  await rechaza("lucaplan_registrar_fondo_terceros", { ...registro, reference: "f", date: dia(-2) }, /futura/)
  await rechaza("lucaplan_registrar_fondo_terceros", { ...registro, reference: "u", currency: "USD" }, /está en CLP/)
  await rechaza("lucaplan_registrar_fondo_terceros", { ...registro, reference: "t", accountId: tarjeta.id }, /cupo o una línea no son dinero/)
  actual = await posicion(principal)
  assert.deepEqual([actual.unreflected, actual.ownCash], [640000, propiaAntes], "un abono sin reflejar no cambia la caja propia")
  assert.equal(actual.inBank, actual.bankBalance + 640000, "pero ya está en el banco")
  assert.equal(await plan(), sinTerceros)

  const snapshotAt = new Date(Date.now() - 60_000).toISOString()
  const documento = {
    source: "cartola:ficticia", snapshotAt,
    buckets: [
      { kind: "cash", currency: "CLP", limit: 0, used: 0, available: 3840000 },
      { kind: "overdraft", currency: "CLP", limit: 1000000, used: 0, available: 1000000 },
    ],
    rows: [
      { date: dia(3), description: "Transferencia de Ana Prueba", amount: 4000000, currency: "CLP", direction: "credit", kind: "income" },
      { date: dia(3), description: "Transferencia de Beto Prueba", amount: 1000000, currency: "CLP", direction: "credit", kind: "income" },
      { date: dia(3), description: "Transferencia a Ana Prueba", amount: 1500000, currency: "CLP", direction: "debit", kind: "purchase" },
      { date: dia(1), description: "Transferencia de Carla Prueba", amount: 640000, currency: "CLP", direction: "credit", kind: "income" },
    ],
  }
  const propuesta = await ok("lucaplan_proponer_conciliacion", { accountId: principal.id, document: documento })
  assert.deepEqual([propuesta.matched.length, propuesta.ambiguous.length, propuesta.reconcileInput.additions.length], [4, 0, 0], "la cartola reconoce los cuatro y no agrega ninguno")
  assert.equal(propuesta.retentionNotices, undefined)
  const { previewToken } = await ok("lucaplan_previsualizar_conciliacion", propuesta.reconcileInput)
  await escribir("lucaplan_aplicar_conciliacion", { ...propuesta.reconcileInput, previewToken })
  const confirmado = await prisma.transaction.findUniqueOrThrow({ where: { id: registrado.transactionId } })
  assert.deepEqual([confirmado.origin, confirmado.internalKind, Number(confirmado.amount)], ["statement", "third_party", 640000])
  assert.equal((await escribir("lucaplan_registrar_fondo_terceros", registro)).created, false, "reintentar tras la cartola no duplica")
  actual = await posicion(principal)
  assert.deepEqual([actual.bankBalance, actual.unreflected, actual.reserved, actual.ownCash], [3840000, 0, 4140000, -300000])
  assert.equal(await plan(), sinTerceros, "conciliar no lo convierte en ingreso")

  const enDolares = await escribir("lucaplan_registrar_fondo_terceros", {
    accountId: dolares.id, date: dia(1), amount: 100.5, currency: "USD", description: "Wire Diana", party: "Diana Prueba", purpose: "Libros", evidence: "Recibo ficticio",
  })
  assert.equal((await posicion(principal)).reserved, 4140000, "los dólares no tocan los pesos")
  assert.equal((await posicion(dolares)).reserved, 100.5)
  await escribir("lucaplan_quitar_fondo_terceros", { entryId: enDolares.entryId, reason: "Registro equivocado" })
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: enDolares.transactionId } })).status, "reversed")
  const historia = await ok("lucaplan_ver_fondo_terceros", { fundId: enDolares.fund.id })
  assert.deepEqual([historia.status, historia.entries[0].voidReason], ["voided", "Registro equivocado"])

  const categoria = await prisma.category.findFirstOrThrow({ where: { userId: demo.id, type: "expense" } })
  const clasificado = await movimiento(principal, "debit", 10000, "Transferencia a Beto Prueba", { categoryId: categoria.id, reviewed: true })
  const conGasto = await plan()
  const parcial = await escribir("lucaplan_devolver_fondo_terceros", { transactionId: clasificado.id, fundId: dos.fund.id, evidence: "Comprobante" })
  assert.equal(await plan(), sinTerceros)
  await escribir("lucaplan_quitar_fondo_terceros", { entryId: parcial.entryId, reason: "Era un gasto mío" })
  assert.equal(await plan(), conGasto, "al quitarlo recupera su categoría y vuelve al gasto")

  const materiales = await movimiento(principal, "debit", 300000, "Materiales de prueba", { categoryId: categoria.id, reviewed: true })
  const conMateriales = await plan()
  const pago = { transactionId: materiales.id, fundId: dos.fund.id, amount: 200000, evidence: "Boleta ficticia" }
  await rechaza("lucaplan_pagar_con_fondo_terceros", { ...pago, amount: 300001 }, /supera lo que queda de ese gasto/)
  await rechaza("lucaplan_pagar_con_fondo_terceros", { ...pago, transactionId: abonoUno.id }, /ya está en un fondo/)
  const pagado = await escribir("lucaplan_pagar_con_fondo_terceros", pago)
  assert.deepEqual([pagado.fund.spent, pagado.fund.outstanding, pagado.fund.status], [200000, 800000, "partial"])
  assert.equal((await escribir("lucaplan_pagar_con_fondo_terceros", pago)).created, false)
  await rechaza("lucaplan_pagar_con_fondo_terceros", { ...pago, amount: 100000 }, /ya está en un fondo/)
  const usado = async () => {
    const deps = await scopeBudgetPeriod(financeDeps, demo.id, "calendar")
    const { year, month } = await currentBudgetPeriod(deps, demo.id, dia(3))
    const vista = await getBudgetView(deps, demo.id, year, month)
    return [vista.spent, vista.categories.find((c) => c.id === categoria.id)!.used]
  }
  const conPago = await usado()
  const guardado = await prisma.transaction.findUniqueOrThrow({ where: { id: materiales.id } })
  assert.deepEqual([Number(guardado.amount), guardado.categoryId, guardado.isInternal], [300000, categoria.id, false], "el gasto conserva monto y categoría")
  await rechaza("lucaplan_eliminar_movimiento", { transactionId: materiales.id }, /./)
  await assert.rejects(prisma.transaction.update({ where: { id: materiales.id }, data: { amount: 1 } }), /THIRD_PARTY_PROTECTED/)
  const abono = await movimiento(principal, "credit", 150000, "Me devuelven de más")
  await rechaza("lucaplan_vincular_reembolso", { expenseId: materiales.id, creditId: abono.id, amount: 150000, currency: "CLP" }, /excede/)
  await prisma.transaction.delete({ where: { id: abono.id } })
  assert.equal((await ok("lucaplan_ver_movimiento", { transactionId: materiales.id })).capabilities.canDelete, false)
  await escribir("lucaplan_quitar_fondo_terceros", { entryId: pagado.entryId, reason: "Prueba" })
  assert.deepEqual((await usado()).map((n, i) => n - conPago[i]), [200000, 200000], "conectar el gasto lo baja en su categoría y en el total")
  assert.equal(await plan(), conMateriales)
  for (let vez = 0; vez < 15; vez++) {
    const monto = (n: number) => ({ where: { id: materiales.id }, data: { amount: n } })
    await prisma.transaction.update(monto(300000))
    const [conexion] = await Promise.all([
      llamar("lucaplan_pagar_con_fondo_terceros", { ...pago, amount: 300000, operationId: randomUUID() }),
      new Promise((r) => setTimeout(r, vez)).then(() => prisma.transaction.update(monto(1))).catch(() => null),
    ])
    const vigente = await prisma.thirdPartyEntry.findFirst({ where: { transactionId: materiales.id, voidedAt: null }, include: { transaction: true } })
    assert.equal(!!vigente, !conexion.isError)
    if (!vigente) continue
    assert.ok(Number(vigente.amount) <= Number(vigente.transaction!.amount), "editar y conectar a la vez no deja un pago mayor que el gasto")
    await escribir("lucaplan_quitar_fondo_terceros", { entryId: vigente.id, reason: "Carrera" })
  }
  await prisma.transaction.delete({ where: { id: materiales.id } })

  const quitado = await escribir("lucaplan_quitar_fondo_terceros", { entryId: dos.entryId, reason: "Era mío" })
  assert.equal(quitado.voided, true)
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: abonoDos.id } })).creditKind, "income")
  console.log("Fondos de terceros por MCP: custodia, devolución parcial, cartola, aislamiento, carreras y plan intacto OK")
} finally {
  await prisma.pluginOperation.deleteMany({ where: { clientId: { in: clientes } } })
  await prisma.oAuthClient.deleteMany({ where: { clientId: { in: clientes } } })
  for (const { bankId } of cuentas) await prisma.bank.delete({ where: { id: bankId } })
  await prisma.user.delete({ where: { id: otra.id } })
  assert.equal(await prisma.thirdPartyFund.count({ where: { accountId: { in: cuentas.map((c) => c.id) } } }), 0, "borrar la cuenta borra sus fondos")
  await prisma.$disconnect()
}
