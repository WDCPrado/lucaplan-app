import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import assert from "node:assert/strict"
import { pluginTools } from "./plugin.ts"

test("Dado un plan de cuotas, cuando lo creo por chat, entonces la tarjeta exige la compra de origen y el préstamo se crea sin asociar una compra.", () => {
  const schema = pluginTools.lucaplan_crear_plan_cuotas.inputSchema
  const plan = {
    operationId: "crear-plan-cuotas",
    accountId: "cuenta-propia",
    categoryId: "categoria-propia",
    description: "Compra en tres cuotas",
    totalAmount: 90_000,
    installmentsCount: 3,
    startDate: "2026-10-15",
    dayOfMonth: 15,
    tolerancePct: 0,
  }

  assert.equal(schema.safeParse({ ...plan, kind: "card", projected: true }).success, true)
  assert.equal(schema.safeParse({ ...plan, kind: "card", projected: true, paidIndexes: [1] }).success, false)
  assert.equal(schema.safeParse({ ...plan, kind: "loan", projected: true }).success, false)
  assert.equal(schema.safeParse({ ...plan, kind: "card", projected: true, sourceTransactionId: "compra" }).success, false)
  assert.equal(schema.safeParse({ ...plan, kind: "card", projected: true, recurringTemplateId: "r", recurringDate: "2026-10-05" }).success, true)
  assert.equal(schema.safeParse({ ...plan, kind: "card", projected: true, recurringTemplateId: "r" }).success, false)
  assert.equal(schema.safeParse({ ...plan, kind: "card" }).success, false)
  assert.equal(
    schema.safeParse({ ...plan, kind: "card", sourceTransactionId: null }).success,
    false
  )
  assert.equal(
    schema.safeParse({ ...plan, kind: "card", sourceTransactionId: "compra-propia" }).success,
    true
  )
  assert.equal(
    schema.safeParse({ ...plan, kind: "loan", sourceTransactionId: "compra-propia" }).success,
    false
  )
  assert.equal(schema.safeParse({ ...plan, kind: "loan" }).success, true)
  assert.equal(
    schema.safeParse({ ...plan, kind: "loan", sourceTransactionId: null }).success,
    true
  )
})

test("Dado un pago enganchado en la cuota equivocada, cuando el chat pide moverlo, entonces la herramienta lucaplan_mover_pago_cuota es de escritura, exige la clave de operación y acepta destino completo o ninguno", () => {
  const tools: Record<string, { scope: string; readOnly: boolean; inputSchema: { safeParse(v: unknown): { success: boolean } } }> = pluginTools
  const tool = tools.lucaplan_mover_pago_cuota
  assert.ok(tool, "falta la herramienta lucaplan_mover_pago_cuota")
  assert.equal(tool.scope, "finance:write")
  assert.equal(tool.readOnly, false)
  const origen = { operationId: "mover-cuota-6", planId: "viaje-jo", itemId: "cuota-6" }
  const ok = (v: unknown) => tool.inputSchema.safeParse(v).success
  assert.equal(ok(origen), true, "soltar sin destino")
  assert.equal(ok({ ...origen, toPlanId: "credito-consumo", toItemId: "cuota-5" }), true)
  assert.equal(ok({ planId: origen.planId, itemId: origen.itemId }), false, "sin operationId")
  assert.equal(ok({ ...origen, toPlanId: "credito-consumo" }), false, "destino sin cuota")
  assert.equal(ok({ ...origen, toItemId: "cuota-5" }), false, "cuota sin plan destino")
  assert.equal(ok({ ...origen, userId: "otro" }), false, "claves extra")
  assert.equal(ok({ ...origen, transactionId: "tx-265708" }), false, "no elige el movimiento: es el de la cuota")
})

test("reembolso MCP exige gasto, abono, cantidad positiva e idempotencia", () => {
  const schema = pluginTools.lucaplan_vincular_reembolso.inputSchema
  const valid = { expenseId: "gasto-banco", creditId: "abono-banco", amount: 50000, operationId: "reembolso-caso-1" }
  assert.equal(schema.safeParse(valid).success, true)
  assert.equal(schema.safeParse({ ...valid, amount: 0 }).success, false)
  assert.equal(schema.safeParse({ ...valid, amount: -10 }).success, false)
  assert.equal(schema.safeParse({ ...valid, amount: 500.5 }).success, false)
  assert.equal(schema.safeParse({ ...valid, operationId: "" }).success, false)
})
test("Dado una cuota de tarjeta, cuando el chat lee la herramienta lucaplan_pagar_cuota, entonces su descripción dice que el pago de la tarjeta no la cobra sola y que se salda al conciliar la factura", () => {
  const { description } = pluginTools.lucaplan_pagar_cuota
  assert.match(description, /tarjeta/i)
  assert.match(description, /no se (cobran|saldan|pagan) sol/i)
  assert.match(description, /concilia/i)
})

const guiaConciliacion = [
  pluginTools.lucaplan_proponer_conciliacion.description,
  pluginTools.lucaplan_previsualizar_conciliacion.description,
].flatMap((texto) => texto.split(/[.\n]/))

function indicacionesSobre(tema: RegExp) {
  return guiaConciliacion.filter((frase) => tema.test(frase)).join(" ")
}

test("Al conciliar una tarjeta, el chat distingue el estado de cuenta por su cierre o período facturado", () => {
  assert.match(indicacionesSobre(/estado de cuenta/i), /cierre|corte|facturaci[oó]n|per[ií]odo facturado/i)
})

test("El chat distingue los movimientos no facturados de los que entraron al cierre", () => {
  assert.match(indicacionesSobre(/no facturados?/i), /posterior|despu[eé]s|desde|cierre|corte|ciclo|per[ií]odo/i)
})

test("Si el corte está incompleto, el chat recibe instrucciones para detenerse o pedir lo que falta", () => {
  const instrucciones = indicacionesSobre(
    /incomplet|parcial|faltan? (?:el |la |los |las )?(?:saldo|corte|fecha|cupo)/i
  )
  assert.match(instrucciones, /no (?:apli|concil|avan|continu|cier|fij)|pide|solicita|det[eé]n|espera/i)
})

test("Antes de aplicar una conciliación el chat debe obtener la confirmación de la persona", () => {
  const { description } = pluginTools.lucaplan_aplicar_conciliacion
  assert.match(description, /confirmaci[oó]n|confirm[aeó]\b|aprobaci[oó]n|autoriza/i)
  assert.match(description, /usuario|persona|expl[ií]cit|expres[ao]/i)
})

for (const herramienta of ["lucaplan_crear_recurrente", "lucaplan_planificar_recurrente"] as const) {
  test(`${herramienta} solo admite gastos (debit) y así lo indica al chat`, () => {
    const { inputSchema, description } = pluginTools[herramienta]
    const alta = {
      operationId: "alta-internet",
      accountId: "cuenta-propia",
      categoryId: "servicios",
      label: "Internet",
      baseAmount: 20_000,
      tolerancePct: 0,
      periodicity: "monthly",
      dayOfMonth: 5,
      startDate: "2026-10-05",
      endDate: null,
      ...(herramienta === "lucaplan_crear_recurrente" ? { sourceTransactionId: "cobro" } : {}),
    }
    assert.equal(inputSchema.safeParse({ ...alta, direction: "debit" }).success, true)
    assert.equal(inputSchema.safeParse({ ...alta, direction: "credit" }).success, false)
    assert.match(description, /gasto|d[eé]bito|\bdebit\b/i)
  })
}

test("registra un reembolso sin requerir ni admitir un saldo", () => {
  const tool = pluginTools.lucaplan_registrar_reembolso
  const input = { expenseId: "gasto", accountId: "corriente", date: "2026-12-08",
    description: "Transferencia recibida", evidence: "Comprobante demo", amount: 25000,
    operationId: "registro-demo" }
  assert.equal(tool.inputSchema.safeParse(input).success, true)
  for (const invalid of [{ balance: 1 }, { buckets: [] }, { evidence: "" }, { amount: 0 },
    { amount: 1.5 }, { operationId: "" }, { date: "2026-02-30" }, { creditId: "ya-existe" }])
    assert.equal(tool.inputSchema.safeParse({ ...input, ...invalid }).success, false)
})

type ImporteReembolso = { amount: number; currency: "CLP" | "USD" }

function restriccionesImporte({ amount, currency }: ImporteReembolso, { success }: { success: boolean }): string[] {
  const decimales = String(amount).split(".")[1]?.length ?? 0
  const valido = amount > 0 && decimales <= (currency === "CLP" ? 0 : 2)
  return success === valido ? [] : [valido ? "rechaza un importe exacto" : "acepta un importe que su moneda no admite"]
}

test("Modelo · un reembolso va en pesos enteros o en dólares con centavos", () => {
  if (!isDeepStrictEqual(restriccionesImporte({ amount: 10.25, currency: "USD" }, { success: true }), [])) throw new Error("US$10,25 es exacto")
  if (!isDeepStrictEqual(restriccionesImporte({ amount: 10.25, currency: "CLP" }, { success: true }), ["acepta un importe que su moneda no admite"]))
    throw new Error("$10,25 no existe en pesos")
})

test("vincular y registrar aceptan el importe del abono en su propia moneda", () => {
  const vincular = { expenseId: "gasto", creditId: "abono", operationId: "op" }
  const registrar = { expenseId: "gasto", accountId: "cuenta", date: "2026-11-05", description: "Abono",
    evidence: "Comprobante demo", operationId: "op" }
  for (const [schema, base] of [
    [pluginTools.lucaplan_vincular_reembolso.inputSchema, vincular],
    [pluginTools.lucaplan_registrar_reembolso.inputSchema, registrar],
  ] as const) {
    for (const currency of ["CLP", "USD"] as const) {
      for (const amount of [-1, 0, 0.01, 1, 10.25, 10.255, 9700, 9700.5]) {
        const entrada = { amount, currency }
        const real = schema.safeParse({ ...base, ...entrada })
        assert.deepEqual(restriccionesImporte(entrada, real), [], JSON.stringify(entrada))
      }
    }
    const conversion = { clpPerUsd: 950, date: "2026-11-03" }
    const ok = (extra: object) => schema.safeParse({ ...base, amount: 9700, ...extra }).success
    assert.equal(ok({ conversion }), true)
    assert.equal(ok({ currency: "EUR" }), false)
    assert.equal(ok({ amount: 1e308, currency: "USD" }), false)
    assert.equal(ok({ conversion: { clpPerUsd: 950 } }), false, "la tasa va siempre con su fecha")
    assert.equal(ok({ conversion: { ...conversion, clpPerUsd: 0 } }), false)
  }
})
