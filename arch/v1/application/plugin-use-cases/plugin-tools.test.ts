import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import type {
  PluginActor,
  PluginJsonValue,
  PluginOperation,
  PluginOperationKey,
  PluginOperationStore,
} from "../../domain/plugin/plugin.domain.ts"
import type { PluginToolName } from "../../../../lib/schemas/plugin.ts"
import type { EmailBankLink, EmailMailbox } from "../../domain/finance/email-connection.domain.ts"
import type { PendingReading } from "../../domain/finance/mailbox-reading.ts"
import type { EmailConnectionDeps } from "../finance-use-cases/email-connection-use-cases.ts"
import type { LunaInput } from "../finance-use-cases/luna-email-reader.ts"
import { noticeKey, readingPermissionVersion } from "../finance-use-cases/mailbox-intake.ts"
import { managePendingNotice } from "./pending-notices.ts"

type Executor = {
  execute(
    actor: PluginActor,
    toolName: PluginToolName,
    args: Record<string, unknown>
  ): Promise<PluginJsonValue>
}
type Deps = {
  operations: PluginOperationStore
  executor: Executor
  hash(input: string): string
}
const runnerUrl = new URL("./plugin-tools.ts", import.meta.url)
async function run(
  deps: Deps,
  actor: PluginActor,
  tool: string,
  args: unknown
) {
  const runner: {
    executePluginTool(
      deps: Deps,
      actor: PluginActor,
      tool: string,
      args: unknown
    ): Promise<PluginJsonValue>
  } = await import(runnerUrl.href)
  return runner.executePluginTool(deps, actor, tool, args)
}

const actor: PluginActor = {
  userId: "usuario-willy",
  clientId: "cliente-chat",
  scopes: ["finance:read", "finance:write"],
}
const key = (operationId: string, owner = actor): PluginOperationKey => ({
  userId: owner.userId,
  clientId: owner.clientId,
  operationId,
})
const keyText = (value: PluginOperationKey) =>
  JSON.stringify([value.userId, value.clientId, value.operationId])

class MemoryOperations implements PluginOperationStore {
  records = new Map<string, PluginOperation>()
  claims = 0
  failFinish = false
  async claim(
    input: PluginOperationKey & { toolName: string; inputHash: string }
  ) {
    this.claims++
    const previous = this.records.get(keyText(input))
    if (previous) return { claimed: false as const, operation: previous }
    const operation: PluginOperation = {
      ...input,
      status: "pending",
      result: null,
      createdAt: new Date("2026-01-01T12:00:00Z"),
      updatedAt: new Date("2026-01-01T12:00:00Z"),
      finishedAt: null,
    }
    this.records.set(keyText(input), operation)
    return { claimed: true as const, operation }
  }
  async get(input: PluginOperationKey) {
    return this.records.get(keyText(input)) ?? null
  }
  async release(input: PluginOperationKey) {
    if (this.records.get(keyText(input))?.status === "pending")
      this.records.delete(keyText(input))
  }
  async finish(
    input: PluginOperationKey,
    outcome: Parameters<PluginOperationStore["finish"]>[1]
  ) {
    if (this.failFinish) throw new Error("almacenamiento no disponible")
    const existing = await this.get(input)
    if (!existing || existing.status !== "pending") return false
    this.records.set(keyText(input), {
      ...existing,
      ...outcome,
      updatedAt: new Date("2026-01-01T12:01:00Z"),
      finishedAt: new Date("2026-01-01T12:01:00Z"),
    })
    return true
  }
}

function setup(result: PluginJsonValue = { id: "resultado-1" }) {
  const operations = new MemoryOperations()
  const calls: {
    actor: PluginActor
    tool: PluginToolName
    args: Record<string, unknown>
  }[] = []
  const executor: Executor = {
    async execute(owner, tool, args) {
      calls.push({ actor: owner, tool, args })
      return result
    },
  }
  return {
    operations,
    calls,
    deps: {
      operations,
      executor,
      hash: (input: string) => createHash("sha256").update(input).digest("hex"),
    } satisfies Deps,
  }
}
const category = (operationId: string) => ({
  operationId,
  name: "Mascotas",
  type: "expense",
  icon: null,
  color: null,
  description: "Veterinario y alimento",
})

test("reembolso: repetir operationId devuelve el recibo sin volver a ejecutar el aumento", async () => {
  const result = { reimbursementId: "refund", created: true, budgetAdjustment: { applied: true, amount: 20000 } }
  const { deps, calls } = setup(result)
  const input = { expenseId: "expense", creditId: "credit", amount: 20000, operationId: "refund-operation" }
  assert.deepEqual(await run(deps, actor, "lucaplan_vincular_reembolso", input), result)
  assert.deepEqual(await run(deps, actor, "lucaplan_vincular_reembolso", input), result)
  assert.equal(calls.length, 1)
  await assert.rejects(run(deps, actor, "lucaplan_vincular_reembolso", { ...input, amount: 10000 }))
  assert.equal(calls.length, 1)
})
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test("Dado un acceso autorizado, cuando el consultor consulta o modifica mis finanzas, entonces exige el permiso de esa acción y usa la identidad verificada", async () => {
  const { deps, calls, operations } = setup()
  const reader = { ...actor, scopes: ["finance:read"] }
  await run(deps, reader, "lucaplan_listar_cuentas", {})
  assert.deepEqual(calls[0].actor, reader)
  assert.equal(operations.claims, 0, "leer no crea recibos de escritura")
  await assert.rejects(() =>
    run(deps, reader, "lucaplan_crear_categoria", category("sin-permiso"))
  )
  await assert.rejects(() =>
    run(
      deps,
      { ...actor, scopes: ["finance:write"] },
      "lucaplan_listar_cuentas",
      {}
    )
  )
  for (const invalidActor of [
    { ...actor, userId: "" },
    { ...actor, clientId: "" },
    { ...actor, scopes: [] },
  ]) {
    await assert.rejects(() =>
      run(
        deps,
        invalidActor,
        "lucaplan_crear_categoria",
        category("sin-identidad")
      )
    )
  }
  assert.equal(
    calls.length,
    1,
    "una solicitud rechazada nunca llega al caso financiero"
  )
  assert.equal(operations.claims, 0)
  await run(
    deps,
    { ...actor, scopes: ["finance:write"] },
    "lucaplan_crear_categoria",
    category("permitida")
  )
  assert.deepEqual(calls[1].actor, { ...actor, scopes: ["finance:write"] })
})

test("Dado un chat conectado a mi cuenta, cuando pide otra identidad o una herramienta no ofrecida, entonces se rechaza antes de consultar o cambiar datos", async () => {
  const { deps, calls, operations } = setup()
  await run(deps, actor, "lucaplan_listar_categorias", {})
  for (const extra of [
    { userId: "otro" },
    { email: "otro@example.test" },
    { scopes: ["finance:write"] },
  ]) {
    await assert.rejects(() =>
      run(deps, actor, "lucaplan_crear_categoria", {
        ...category("inyeccion"),
        ...extra,
      })
    )
  }
  for (const name of [
    "lucaplan_cambiar_configuracion_global",
    "lucaplan_ejecutar_sql",
    "toString",
    "__proto__",
    "",
  ]) {
    await assert.rejects(() => run(deps, actor, name, {}))
  }
  await assert.rejects(() =>
    run(deps, actor, "lucaplan_proponer_conciliacion", {
      accountId: "corriente",
      document: {
        snapshotAt: "2026-11-10T18:00:00-03:00",
        source: "Cartola",
        buckets: [
          { kind: "cash", currency: "CLP", limit: 0, used: 0, available: 1 },
        ],
        rows: [],
        userId: "otro",
      },
    })
  )
  assert.equal(
    calls.length,
    1,
    "solo la consulta válida de control llegó al ejecutor"
  )
  assert.equal(operations.claims, 0)
})

test("Dado que busco movimientos, cuando indico filtros y tamaño de página, entonces se conservan juntos y solo se admiten páginas de 1 a 100 con desplazamiento no negativo", async () => {
  const { deps, calls } = setup({ items: [], nextOffset: null })
  await run(deps, actor, "lucaplan_buscar_movimientos", {})
  assert.deepEqual(calls[0].args, { offset: 0, limit: 50 })
  const filters = {
    query: "Veterinario",
    direction: "debit",
    categoryId: "mascotas",
    bankName: "Banco de Chile",
    from: "2026-01-01",
    to: "2026-01-31",
    amountMin: 0,
    amountMax: 25000,
    uncategorized: false,
    settledOnly: true,
    offset: 100,
    limit: 100,
  }
  await run(deps, actor, "lucaplan_buscar_movimientos", filters)
  assert.deepEqual(calls[1].args, filters)
  await run(deps, actor, "lucaplan_buscar_movimientos", { limit: 1, offset: 0 })
  const beforeInvalid = calls.length
  for (const args of [
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { offset: -1 },
    { offset: 0.5 },
    { query: "x".repeat(501) },
    { from: "2026-02-30" },
  ]) {
    await assert.rejects(() =>
      run(deps, actor, "lucaplan_buscar_movimientos", args)
    )
  }
  assert.equal(calls.length, beforeInvalid)
})

test("Dado un cambio ya completado, cuando el chat lo repite con la misma clave y datos, entonces devuelve el resultado guardado sin cambiar mis finanzas otra vez", async () => {
  const { deps, calls, operations } = setup({
    id: "categoria-mascotas",
    created: true,
  })
  const input = category("crear-mascotas")
  const first = await run(deps, actor, "lucaplan_crear_categoria", input)
  const repeated = {
    description: input.description,
    color: null,
    icon: null,
    type: input.type,
    name: "  Mascotas  ",
    operationId: input.operationId,
  }
  assert.deepEqual(
    await run(deps, actor, "lucaplan_crear_categoria", repeated),
    first
  )
  assert.equal(calls.length, 1)
  assert.equal(Object.hasOwn(calls[0].args, "operationId"), false)
  const receipt = await operations.get(key(input.operationId))
  assert.equal(receipt?.status, "completed")
  assert.deepEqual(receipt?.result, first)
})

test("Dado una clave usada para crear Mascotas, cuando el chat cambia los datos o pide otra acción con esa clave, entonces informa el conflicto sin ejecutar el cambio", async () => {
  const { deps, calls } = setup()
  await run(deps, actor, "lucaplan_crear_categoria", category("clave-ocupada"))
  await assert.rejects(() =>
    run(deps, actor, "lucaplan_crear_categoria", {
      ...category("clave-ocupada"),
      name: "Comida",
    })
  )
  await assert.rejects(() =>
    run(deps, actor, "lucaplan_eliminar_categoria", {
      operationId: "clave-ocupada",
      categoryId: "mascotas",
    })
  )
  assert.equal(calls.length, 1)
})

test("Dado dos pedidos simultáneos para el mismo cambio, cuando compiten por su clave, entonces solo uno modifica mis finanzas y el otro espera una comprobación del estado", async () => {
  const { deps, operations } = setup()
  const entered = deferred()
  const release = deferred()
  let writes = 0
  deps.executor.execute = async () => {
    writes++
    entered.resolve()
    await release.promise
    return { id: "una-sola-categoria" }
  }
  const first = run(
    deps,
    actor,
    "lucaplan_crear_categoria",
    category("simultanea")
  )
  const observed = first.catch((error: unknown) => {
    entered.resolve()
    throw error
  })
  void observed.catch(() => {})
  await entered.promise
  try {
    if (writes === 0) await observed
    await assert.rejects(() =>
      run(deps, actor, "lucaplan_crear_categoria", category("simultanea"))
    )
    assert.equal(writes, 1)
    assert.equal((await operations.get(key("simultanea")))?.status, "pending")
  } finally {
    release.resolve()
  }
  assert.deepEqual(await observed, { id: "una-sola-categoria" })
  assert.equal((await operations.get(key("simultanea")))?.status, "completed")
})

test("Dado un cambio pendiente, fallido o de resultado incierto, cuando vuelvo a pedirlo con la misma clave, entonces se conserva su estado y no se repite automáticamente", async () => {
  for (const status of ["pending", "uncertain", "failed"] as const) {
    const { deps, calls, operations } = setup()
    await run(deps, actor, "lucaplan_crear_categoria", category("no-repetir"))
    const receipt = await operations.get(key("no-repetir"))
    assert.ok(receipt)
    operations.records.set(keyText(key("no-repetir")), {
      ...receipt,
      status,
      result: null,
    })
    await assert.rejects(() =>
      run(deps, actor, "lucaplan_crear_categoria", category("no-repetir"))
    )
    assert.equal(calls.length, 1, status)
    assert.equal((await operations.get(key("no-repetir")))?.status, status)
  }
})

test("Dado un error después de iniciar un cambio, cuando no se puede asegurar qué se guardó, entonces queda incierto y el chat no recibe secretos ni detalles internos", async () => {
  const { deps, operations } = setup()
  const privateDetail = "postgresql://usuario:clave-SECRETA@db.interna/finanzas"
  let writes = 0
  deps.executor.execute = async () => {
    writes++
    throw new Error(privateDetail)
  }
  let caught: unknown
  try {
    await run(
      deps,
      actor,
      "lucaplan_crear_categoria",
      category("error-despues-de-escribir")
    )
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof Error)
  assert.equal(String(caught).includes(privateDetail), false)
  const receipt = await operations.get(key("error-despues-de-escribir"))
  assert.equal(receipt?.status, "uncertain")
  assert.equal(JSON.stringify(receipt?.result).includes(privateDetail), false)
  await assert.rejects(() =>
    run(
      deps,
      actor,
      "lucaplan_crear_categoria",
      category("error-despues-de-escribir")
    )
  )
  assert.equal(writes, 1)
})

test("Dado una operación registrada desde mi chat, cuando otro usuario o cliente usa la misma clave, entonces no ve mi resultado y su operación permanece independiente", async () => {
  const { deps, calls } = setup({ id: "categoria-privada" })
  await run(deps, actor, "lucaplan_crear_categoria", category("misma-clave"))
  const mine = await run(deps, actor, "lucaplan_ver_operacion", {
    operationId: "misma-clave",
  })
  assert.ok(mine && typeof mine === "object" && !Array.isArray(mine))
  assert.equal(mine.status, "completed")
  assert.deepEqual(mine.result, { id: "categoria-privada" })
  for (const other of [
    { ...actor, userId: "otra-persona" },
    { ...actor, clientId: "otra-aplicacion" },
  ]) {
    assert.equal(
      await run(deps, other, "lucaplan_ver_operacion", {
        operationId: "misma-clave",
      }),
      null
    )
    await run(deps, other, "lucaplan_crear_categoria", category("misma-clave"))
    const theirs = await run(deps, other, "lucaplan_ver_operacion", {
      operationId: "misma-clave",
    })
    assert.ok(theirs && typeof theirs === "object" && !Array.isArray(theirs))
    assert.equal(theirs.status, "completed")
  }
  assert.equal(
    calls.length,
    3,
    "consultar recibos nunca llama al ejecutor financiero"
  )
  assert.deepEqual(
    calls.map((call) => [call.actor.userId, call.actor.clientId]),
    [
      [actor.userId, actor.clientId],
      ["otra-persona", actor.clientId],
      [actor.userId, "otra-aplicacion"],
    ]
  )
})

test("Dado un cambio ejecutado cuyo resultado no pudo guardarse, cuando el chat reintenta, entonces se bloquea otra ejecución para no duplicar el efecto financiero", async () => {
  const { deps, calls, operations } = setup()
  operations.failFinish = true
  await assert.rejects(() =>
    run(deps, actor, "lucaplan_crear_categoria", category("respuesta-perdida"))
  )
  assert.equal(calls.length, 1)
  operations.failFinish = false
  await assert.rejects(() =>
    run(deps, actor, "lucaplan_crear_categoria", category("respuesta-perdida"))
  )
  assert.equal(calls.length, 1)
  assert.notEqual(
    (await operations.get(key("respuesta-perdida")))?.status,
    "completed"
  )
})

test("Dado un pago enganchado en la cuota equivocada, cuando el chat pide moverlo dos veces con la misma clave, entonces se mueve una sola vez y solo con permiso de escritura", async () => {
  const { deps, calls } = setup({ moved: true })
  const pedido = {
    operationId: "mover-cargo-265708",
    planId: "viaje-jo",
    itemId: "cuota-6",
    toPlanId: "credito-consumo",
    toItemId: "cuota-5",
  }
  await assert.rejects(() =>
    run(
      deps,
      { ...actor, scopes: ["finance:read"] },
      "lucaplan_mover_pago_cuota",
      pedido
    )
  )
  const first = await run(deps, actor, "lucaplan_mover_pago_cuota", pedido)
  const again = await run(deps, actor, "lucaplan_mover_pago_cuota", pedido)
  assert.deepEqual(again, first)
  assert.equal(calls.length, 1, "repetir la clave no mueve el pago otra vez")
  assert.equal(calls[0].tool, "lucaplan_mover_pago_cuota")
  assert.deepEqual(calls[0].args, {
    planId: pedido.planId,
    itemId: pedido.itemId,
    toPlanId: pedido.toPlanId,
    toItemId: pedido.toItemId,
  })
})

test("Dado un cambio rechazado por una regla antes de escribir, cuando el chat lo corrige con la misma clave, entonces se ejecuta; un error tras empezar queda incierto", async () => {
  const { deps, operations } = setup({ id: "ok" })
  const { NotOwnerError } =
    await import("../../domain/finance/finance.domain.ts")
  let fail: Error | null = new NotOwnerError()
  deps.executor.execute = async () => {
    if (fail) throw fail
    return { id: "ok" }
  }
  await assert.rejects(
    run(deps, actor, "lucaplan_crear_categoria", category("rechazo")),
    /Rechazado sin cambios: .*no existe o no pertenece/
  )
  assert.equal(
    await operations.get(key("rechazo")),
    null,
    "el rechazo libera la clave"
  )
  fail = null
  assert.deepEqual(
    await run(deps, actor, "lucaplan_crear_categoria", {
      ...category("rechazo"),
      name: "Corregida",
    }),
    { id: "ok" }
  )
  fail = new Error("conexión cortada")
  await assert.rejects(
    run(deps, actor, "lucaplan_crear_categoria", category("incierto")),
    /Resultado incierto/
  )
  assert.equal((await operations.get(key("incierto")))?.status, "uncertain")
  await assert.rejects(
    run(deps, actor, "lucaplan_buscar_movimientos", { limit: 0 }),
    /limit: /,
    "el error de argumentos dice qué campo falló"
  )
})

test("MCP conserva la confirmación explícita de otra glosa y no acepta un texto como autorización", async () => {
  const { deps, calls } = setup({ ok: true })
  const input = {
    id: "arriendo", transactionId: "abono", operationId: "confirmar-arriendo",
    confirmDifferentDescription: true,
  }
  const tool = "lucaplan_vincular_pago_recurrente"
  await assert.rejects(run(deps, actor, tool, { ...input, confirmDifferentDescription: "true" }))
  assert.equal(calls.length, 0)
  await run(deps, actor, tool, input)
  await run(deps, actor, tool, input)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].args.confirmDifferentDescription, true)
})

const noticeManager: PluginActor = {
  ...actor,
  scopes: ["bank_notices:manage"],
}
const noticeSelection = {
  noticeId: "aviso-pendiente",
  revision: 0,
  permissionVersion: "a".repeat(64),
}
const noticeRequests = [
  { tool: "lucaplan_listar_avisos_pendientes", args: {}, write: false },
  { tool: "lucaplan_revisar_aviso", args: noticeSelection, write: false },
  {
    tool: "lucaplan_corregir_aviso",
    args: {
      ...noticeSelection,
      accountId: "cuenta-demo",
      amount: 14891,
      currency: "CLP",
      date: "2026-01-01",
      confirmed: true,
      operationId: "corregir-aviso",
    },
    write: true,
  },
  {
    tool: "lucaplan_reintentar_aviso_luna",
    args: {
      ...noticeSelection,
      confirmCredits: true,
      operationId: "reintentar-aviso",
    },
    write: true,
  },
  {
    tool: "lucaplan_marcar_aviso_revisado",
    args: {
      ...noticeSelection,
      confirmed: true,
      operationId: "marcar-aviso",
    },
    write: true,
  },
] satisfies { tool: string; args: Record<string, unknown>; write: boolean }[]

function restriccionesAccesoAvisos(
  entrada: { permitido: boolean; escritura: boolean },
  salida: { status: number; ejecuciones: number; recibos: number }
) {
  const violaciones: string[] = []
  if (salida.status !== (entrada.permitido ? 200 : 403))
    violaciones.push("Solo el permiso de gestionar avisos permite esta acción")
  if (salida.ejecuciones !== (entrada.permitido ? 1 : 0))
    violaciones.push("Una acción autorizada se ejecuta una vez y una denegada nunca")
  if (salida.recibos !== (entrada.permitido && entrada.escritura ? 1 : 0))
    violaciones.push("Solo una escritura autorizada reserva un recibo")
  return violaciones
}

async function observarAccesoAvisos(
  state: ReturnType<typeof setup>,
  owner: PluginActor,
  request: (typeof noticeRequests)[number]
) {
  let status = 200
  let requiredScope: unknown
  try {
    await run(state.deps, owner, request.tool, request.args)
  } catch (error) {
    if (!(error instanceof Error) || !("status" in error)) throw error
    status = error.status as number
    requiredScope = "requiredScope" in error ? error.requiredScope : null
  }
  return {
    status,
    requiredScope,
    ejecuciones: state.calls.length,
    recibos: state.operations.claims,
  }
}

test("Modelo · gestionar avisos exige su permiso y solo sus escrituras reservan un recibo", () => {
  if (!isDeepStrictEqual(restriccionesAccesoAvisos(
    { permitido: true, escritura: false },
    { status: 200, ejecuciones: 1, recibos: 0 }
  ), [])) throw new Error("Una revisión autorizada consulta sin reservar escrituras")
  if (!isDeepStrictEqual(restriccionesAccesoAvisos(
    { permitido: false, escritura: true },
    { status: 403, ejecuciones: 1, recibos: 0 }
  ), ["Una acción autorizada se ejecuta una vez y una denegada nunca"]))
    throw new Error("Sin permiso no se permite llegar al ejecutor")
})

test("Dado un chat conectado, cuando gestiona avisos pendientes, entonces solo el permiso de gestionar avisos permite las cinco acciones y consultar no reserva escrituras", async () => {
  for (const request of noticeRequests) {
    for (const scopes of [
      ["bank_notices:manage"],
      [],
      ["bank_notices:read"],
      ["finance:read"],
      ["finance:write"],
      ["finance:read", "finance:write", "bank_notices:read"],
    ]) {
      const state = setup()
      const salida = await observarAccesoAvisos(state, { ...actor, scopes }, request)
      const permitido = scopes.includes("bank_notices:manage")
      assert.deepEqual(restriccionesAccesoAvisos(
        { permitido, escritura: request.write },
        salida
      ), [], `${request.tool}: ${scopes.join(" ")}`)
      if (!permitido) assert.equal(salida.requiredScope, "bank_notices:manage")
      else assert.deepEqual(state.calls[0].actor, { ...actor, scopes })
    }
  }
})

test("Dado un chat autorizado a gestionar avisos, cuando intenta elegir persona o buzón en el pedido, entonces se rechaza y la identidad sigue siendo la de su conexión", async () => {
  for (const request of noticeRequests) {
    const { deps, calls, operations } = setup()
    await run(deps, noticeManager, request.tool, request.args)
    for (const extra of [
      { userId: "otra-persona" },
      { mailboxId: "otro-buzon" },
      { email: "otra@example.test" },
      { scopes: ["bank_notices:manage"] },
    ]) {
      await assert.rejects(
        run(deps, noticeManager, request.tool, { ...request.args, ...extra }),
        /Argumentos inválidos/,
        request.tool
      )
    }
    assert.equal(calls.length, 1)
    assert.equal(operations.claims, request.write ? 1 : 0)
    assert.deepEqual(calls[0].actor, noticeManager)
  }
})

test("Dado un aviso pendiente, cuando el chat lo revisa o resuelve, entonces exige su revisión entera desde cero y los 64 caracteres hexadecimales del permiso leído", async () => {
  for (const request of noticeRequests.slice(1)) {
    const { deps, calls, operations } = setup()
    for (const revision of [0, 17]) {
      await run(deps, noticeManager, request.tool, {
        ...request.args,
        revision,
        ...(request.write ? { operationId: `${request.tool}-${revision}` } : {}),
      })
    }
    for (const invalid of [
      { noticeId: "" },
      { revision: undefined },
      { revision: -1 },
      { revision: 0.5 },
      { revision: "0" },
      { permissionVersion: undefined },
      { permissionVersion: "a".repeat(63) },
      { permissionVersion: "a".repeat(65) },
      { permissionVersion: "g".repeat(64) },
      { permissionVersion: "A".repeat(64) },
    ]) {
      await assert.rejects(
        run(deps, noticeManager, request.tool, { ...request.args, ...invalid }),
        /Argumentos inválidos/,
        `${request.tool}: ${JSON.stringify(invalid)}`
      )
    }
    assert.equal(calls.length, 2)
    assert.equal(operations.claims, request.write ? 2 : 0)
  }
})

test("Dado un aviso por resolver, cuando el chat corrige o marca revisado exige confirmación y cuando pide Luna exige aceptar créditos, siempre con el valor verdadero explícito", async () => {
  for (const request of noticeRequests.filter((request) => request.write)) {
    const { deps, calls, operations } = setup()
    const confirmation = request.tool === "lucaplan_reintentar_aviso_luna"
      ? "confirmCredits" : "confirmed"
    await run(deps, noticeManager, request.tool, request.args)
    for (const value of [undefined, false, "true", 1, null]) {
      await assert.rejects(
        run(deps, noticeManager, request.tool, {
          ...request.args,
          [confirmation]: value,
        }),
        /Argumentos inválidos/,
        `${request.tool}: ${String(value)}`
      )
    }
    await assert.rejects(
      run(deps, noticeManager, request.tool, { ...request.args, operationId: undefined }),
      /Argumentos inválidos/
    )
    assert.equal(calls.length, 1)
    assert.equal(operations.claims, 1)
    assert.equal(calls[0].args[confirmation], true)
  }
})

test("Dado una corrección manual del aviso, cuando se indica cuenta y monto, entonces acepta pesos enteros o dólares con dos decimales y rechaza montos fuera de sus límites", async () => {
  const request = noticeRequests[2]
  for (const [currency, amount, valid] of [
    ["CLP", 1, true],
    ["CLP", 14891, true],
    ["CLP", 999_999_999_999, true],
    ["CLP", 1_000_000_000_000, false],
    ["CLP", 0, false],
    ["CLP", -1, false],
    ["CLP", 1.01, false],
    ["USD", 0.01, true],
    ["USD", 14.89, true],
    ["USD", 0.001, false],
    ["USD", Infinity, false],
    ["USD", NaN, false],
    ["EUR", 1, false],
    ["CLP", "14891", false],
  ] as const) {
    const { deps, calls, operations } = setup()
    const args = { ...request.args, currency, amount }
    if (valid) await run(deps, noticeManager, request.tool, args)
    else await assert.rejects(run(deps, noticeManager, request.tool, args), /Argumentos inválidos/)
    assert.equal(calls.length, valid ? 1 : 0, `${currency}: ${amount}`)
    assert.equal(operations.claims, valid ? 1 : 0)
  }
  for (const invalid of [
    { accountId: "" },
    { accountId: "  " },
    { accountId: "a".repeat(129) },
    { balance: 50000 },
    { rawEmail: "texto del banco" },
  ]) {
    const { deps, calls, operations } = setup()
    await assert.rejects(run(deps, noticeManager, request.tool, { ...request.args, ...invalid }), /Argumentos inválidos/)
    assert.equal(calls.length, 0)
    assert.equal(operations.claims, 0)
  }
})

test("Dado una corrección cerca de medianoche en Chile, cuando se elige la fecha del aviso, entonces acepta desde el año 2000 hasta hoy y el día siguiente solo al cambiar el día local", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T02:59:59.999Z") })
  const request = noticeRequests[2]
  for (const [date, valid] of [
    ["2000-01-01", true],
    ["1999-12-31", false],
    ["2026-12-29", true],
    ["2026-12-30", true],
    ["2026-12-31", false],
    ["2026-02-29", false],
    ["2026-12-30T12:00:00Z", false],
  ] as const) {
    const { deps, calls } = setup()
    const args = { ...request.args, date }
    if (valid) await run(deps, noticeManager, request.tool, args)
    else await assert.rejects(run(deps, noticeManager, request.tool, args), /Argumentos inválidos/)
    assert.equal(calls.length, valid ? 1 : 0, date)
  }
  t.mock.timers.tick(1)
  const { deps, calls } = setup()
  await run(deps, noticeManager, request.tool, { ...request.args, date: "2026-12-31" })
  assert.equal(calls.length, 1)
})

test("Dado un aviso ya corregido, reintentado o marcado revisado, cuando el chat repite la misma clave, entonces recupera el recibo sin otro efecto y cambiar datos o acción produce conflicto", async () => {
  for (const request of noticeRequests.filter((request) => request.write)) {
    const result = { noticeId: "aviso-pendiente", revision: 1, resolved: true }
    const { deps, calls, operations } = setup(result)
    assert.deepEqual(await run(deps, noticeManager, request.tool, request.args), result)
    assert.deepEqual(await run(deps, noticeManager, request.tool, request.args), result)
    await assert.rejects(
      run(deps, noticeManager, request.tool, { ...request.args, revision: 1 }),
      { status: 409 }
    )
    const other = request.tool === "lucaplan_marcar_aviso_revisado"
      ? noticeRequests[3] : noticeRequests[4]
    await assert.rejects(
      run(deps, noticeManager, other.tool, { ...other.args, operationId: request.args.operationId }),
      { status: 409 }
    )
    assert.equal(calls.length, 1)
    assert.equal(Object.hasOwn(calls[0].args, "operationId"), false)
    assert.equal((await operations.get(key(request.args.operationId as string, noticeManager)))?.status, "completed")
  }
})

test("Dado dos reintentos simultáneos del mismo aviso con Luna, cuando comparten clave, entonces solo uno inicia la lectura que consume créditos y el otro espera el recibo", async () => {
  const request = noticeRequests[3]
  const { deps, operations } = setup()
  const entered = deferred()
  const release = deferred()
  let reads = 0
  deps.executor.execute = async () => {
    reads++
    entered.resolve()
    await release.promise
    return { noticeId: "aviso-pendiente", retried: true }
  }
  const first = run(deps, noticeManager, request.tool, request.args)
  const observed = first.catch((error: unknown) => {
    entered.resolve()
    throw error
  })
  void observed.catch(() => {})
  await entered.promise
  try {
    if (reads === 0) await observed
    await assert.rejects(run(deps, noticeManager, request.tool, request.args), { status: 409 })
    assert.equal(reads, 1)
    assert.equal((await operations.get(key("reintentar-aviso", noticeManager)))?.status, "pending")
  } finally {
    release.resolve()
  }
  assert.deepEqual(await observed, { noticeId: "aviso-pendiente", retried: true })
  assert.deepEqual(await run(deps, noticeManager, request.tool, request.args), { noticeId: "aviso-pendiente", retried: true })
  assert.equal(reads, 1)
})

test("Dado un recibo sensible de gestión de avisos, cuando se consulta la operación sin ese permiso, entonces no entrega su contenido aunque conserve permisos financieros o de lectura de avisos", async () => {
  for (const request of noticeRequests.filter((request) => request.write)) {
    const secret = `contenido-privado-${request.tool}`
    const { deps, calls, operations } = setup()
    const operationId = request.args.operationId as string
    const operationKey = key(operationId)
    operations.records.set(keyText(operationKey), {
      ...operationKey,
      toolName: request.tool,
      inputHash: "hash-del-pedido",
      status: "completed",
      result: { noticeId: "aviso-pendiente", description: secret },
      createdAt: new Date("2026-12-30T12:00:00Z"),
      updatedAt: new Date("2026-12-30T12:00:00Z"),
      finishedAt: new Date("2026-12-30T12:00:00Z"),
    })
    const authorized = await run(deps, {
      ...actor,
      scopes: ["finance:read", "bank_notices:manage"],
    }, "lucaplan_ver_operacion", { operationId })
    assert.ok(authorized && typeof authorized === "object" && !Array.isArray(authorized))
    assert.deepEqual(authorized.result, { noticeId: "aviso-pendiente", description: secret })
    for (const scopes of [
      ["finance:read"],
      ["finance:read", "finance:write", "bank_notices:read"],
    ]) {
      let visible: PluginJsonValue = null
      try {
        visible = await run(deps, { ...actor, scopes }, "lucaplan_ver_operacion", { operationId })
      } catch (error) {
        assert.ok(error instanceof Error && "status" in error)
        assert.equal(error.status, 403)
        assert.equal(String(error).includes(secret), false)
      }
      assert.equal(JSON.stringify(visible).includes(secret), false, request.tool)
    }
    assert.equal(calls.length, 0)
    assert.equal(operations.claims, 0)
  }
})

function prepararReintentoReal() {
  const owner: PluginActor = { ...noticeManager, userId: "persona-ficticia" }
  const inicio = new Date("2026-12-01T12:00:00Z")
  const fecha = new Date("2026-12-21T12:00:00Z")
  let mailbox: EmailMailbox = {
    id: "buzon-ficticio", userId: owner.userId, emailProvider: "gmail",
    emailAddress: "persona-ficticia@example.test", status: "active",
    createdAt: inicio, deltaLink: null, subscriptionId: null,
    subscriptionExpiresAt: null, lastSyncedAt: inicio, lastError: null,
    discardedCount: 0, readingMode: "both", lunaSince: inicio,
    transfersSince: inicio,
  }
  const links: EmailBankLink[] = [{
    id: "vinculo-ficticio", userId: owner.userId, mailboxId: mailbox.id,
    bankId: "banco-ficticio", bankProvider: "bancochile", label: null,
    status: "active", createdAt: inicio, lastBalanceReconciledAt: null,
    skippedCount: 0,
  }]
  const message = {
    id: "mensaje-ficticio", internetMessageId: "<aviso@example.test>",
    from: "no-reply@mail.machbank.cl", subject: "Recibiste una transferencia de Persona Ficticia",
    receivedAt: fecha,
    htmlBody: "Acabas de recibir una transferencia. Fecha 21/12/2026. Banco destino Banco de Chile Cuenta destino 123456789 Monto $19.827",
  }
  let pending: PendingReading = {
    id: "aviso-ficticio", revision: 3, correctedAccountId: null,
    messageKey: noticeKey(message), reason: "incomplete", senderBank: "MACHBANK",
    receivedAt: fecha, incomingTransfer: true,
  }
  let lecturas = 0
  let duranteLuna = () => {}
  const emailDeps = {
    mailboxes: { findById: async () => ({ ...mailbox }) },
    links: {
      listByUser: async () => links.map((link) => ({ ...link, mailbox: { ...mailbox } })),
      listByMailbox: async () => links.map((link) => ({ ...link })),
    },
    mail: { listTransferMessages: async () => [message] },
    store: {
      listInstruments: async () => ({
        accounts: [{ id: "cuenta-ficticia", accountType: "checking", currency: "CLP", externalRef: "123456789", cardLast4: null }],
        buckets: [],
      }),
      readings: { getPending: async () => ({ ...pending }) },
    },
    luna: { read: async (input: LunaInput, guard?: () => Promise<void>) => {
      await guard?.()
      lecturas++
      duranteLuna()
      return {
        kind: "credit", source: null,
        amount: input.evidence.find((e) => e.kind === "amount")?.id ?? null,
        date: input.evidence.find((e) => e.kind === "date")?.id ?? null,
        instrument: input.evidence.find((e) => e.kind === "account")?.id ?? null,
        cashAccount: null, cashAmount: null, paymentTarget: null,
      }
    } },
    lunaAvailable: async () => true,
    isPaused: async () => false,
  } as unknown as EmailConnectionDeps
  const { deps, operations } = setup()
  deps.executor.execute = async (authenticated, tool, args) => {
    if (tool !== "lucaplan_reintentar_aviso_luna") throw new Error("Herramienta inesperada")
    const result = await managePendingNotice(emailDeps, authenticated.userId, {
      noticeId: args.noticeId as string,
      revision: args.revision as number,
      permissionVersion: args.permissionVersion as string,
      action: "retry",
    })
    return JSON.parse(JSON.stringify(result)) as PluginJsonValue
  }
  const input = () => ({
    noticeId: pending.id, revision: pending.revision,
    permissionVersion: readingPermissionVersion(mailbox, links),
    confirmCredits: true, operationId: "reintento-con-creditos",
  })
  return {
    owner, deps, operations, input,
    get lecturas() { return lecturas },
    cambiar: (borde: "revision" | "permiso") => {
      if (borde === "revision") pending = { ...pending, revision: pending.revision + 1 }
      else mailbox = { ...mailbox, readingMode: "luna" }
    },
    restaurar: () => {
      pending = { ...pending, revision: 3 }
      mailbox = { ...mailbox, readingMode: "both" }
      duranteLuna = () => {}
    },
    duranteLuna: (fn: () => void) => { duranteLuna = fn },
  }
}

type ResultadoReintento = {
  rechazo: string
  detalle: boolean
  recibo: PluginOperation["status"] | null
  lecturasIniciales: number
  lecturasFinales: number
  siguienteAceptado: boolean
}

function restriccionesCobroReintento(
  momento: "antes" | "despues",
  salida: ResultadoReintento
) {
  const violaciones: string[] = []
  if (salida.detalle) violaciones.push("El aviso cambiado no entrega una propuesta")
  if (momento === "despues") {
    if (!salida.rechazo.startsWith("Resultado incierto:"))
      violaciones.push("Después del consumo no se asegura que no hubo cambios")
    if (salida.recibo !== "uncertain")
      violaciones.push("El consumo conserva la clave con un recibo incierto")
    if (salida.lecturasIniciales !== 1 || salida.lecturasFinales !== 1 || salida.siguienteAceptado)
      violaciones.push("Repetir la clave después del consumo no vuelve a pagar Luna")
  } else {
    if (!salida.rechazo.startsWith("Rechazado sin cambios:") || salida.recibo !== null)
      violaciones.push("Antes del consumo se rechaza y libera la clave para corregir")
    if (salida.lecturasIniciales !== 0 || salida.lecturasFinales !== 1 || !salida.siguienteAceptado)
      violaciones.push("El rechazo previo no cobra y permite una lectura tras corregir")
  }
  return violaciones
}

test("Modelo · la clave se conserva tras consumir Luna y se libera si el rechazo fue previo", () => {
  const despues: ResultadoReintento = {
    rechazo: "Resultado incierto: revisa la operación", detalle: false,
    recibo: "uncertain", lecturasIniciales: 1, lecturasFinales: 1, siguienteAceptado: false,
  }
  if (!isDeepStrictEqual(restriccionesCobroReintento("despues", despues), []))
    throw new Error("Una lectura consumida mantiene el recibo incierto y no vuelve a cobrarse")
  if (!isDeepStrictEqual(restriccionesCobroReintento("despues", { ...despues, recibo: null, lecturasFinales: 2 }), [
    "El consumo conserva la clave con un recibo incierto",
    "Repetir la clave después del consumo no vuelve a pagar Luna",
  ])) throw new Error("El modelo debe detectar la clave liberada y el segundo cobro")
  if (!isDeepStrictEqual(restriccionesCobroReintento("antes", {
    rechazo: "Rechazado sin cambios: vuelve a listar", detalle: false,
    recibo: null, lecturasIniciales: 0, lecturasFinales: 1, siguienteAceptado: true,
  }), [])) throw new Error("El rechazo previo deja corregir sin cobrar el intento rechazado")
})

async function observarReintentoReal(momento: "antes" | "despues", borde: "revision" | "permiso") {
  const f = prepararReintentoReal()
  const input = f.input()
  if (momento === "antes") f.cambiar(borde)
  else f.duranteLuna(() => f.cambiar(borde))
  let rechazo = ""
  let detalle = false
  try {
    await run(f.deps, f.owner, "lucaplan_reintentar_aviso_luna", input)
    detalle = true
  } catch (error) {
    if (!(error instanceof Error)) throw error
    rechazo = error.message
  }
  const recibo = await f.operations.get(key(input.operationId, f.owner))
  const lecturasIniciales = f.lecturas
  if (momento === "despues") f.restaurar()
  let siguienteAceptado = false
  try {
    await run(f.deps, f.owner, "lucaplan_reintentar_aviso_luna", {
      ...input, ...(momento === "antes" ? { ...f.input(), operationId: input.operationId } : {}),
    })
    siguienteAceptado = true
  } catch (error) {
    if (!(error instanceof Error) || !("status" in error) || error.status !== 409) throw error
  }
  return {
    rechazo, detalle, recibo: recibo?.status ?? null,
    lecturasIniciales, lecturasFinales: f.lecturas, siguienteAceptado,
  }
}

test("Dado un reintento confirmado con Luna, cuando cambia la revisión o el permiso después de consumir créditos, entonces no entrega el detalle, conserva un recibo incierto y repetir la clave no cobra otra vez", async () => {
  for (const borde of ["revision", "permiso"] as const) {
    const salida = await observarReintentoReal("despues", borde)
    assert.deepEqual(restriccionesCobroReintento("despues", salida), [], `${borde}: ${JSON.stringify(salida)}`)
  }
})

test("Dado un aviso o permiso cambiado antes del reintento, cuando se rechaza y se corrigen los datos, entonces no cobra el intento rechazado y permite reutilizar la clave", async () => {
  for (const borde of ["revision", "permiso"] as const) {
    const salida = await observarReintentoReal("antes", borde)
    assert.deepEqual(restriccionesCobroReintento("antes", salida), [], `${borde}: ${JSON.stringify(salida)}`)
  }
})
