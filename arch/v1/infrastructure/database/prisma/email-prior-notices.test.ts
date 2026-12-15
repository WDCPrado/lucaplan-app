import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { possibleCopy } from "../../../domain/finance/email-source.ts"
import type { Prisma, PrismaClient } from "./generated/client.ts"

const cambio = new Date("2026-12-10T10:00:00Z")
const recepcion = new Date("2026-11-29T23:59:00Z")
const compra = {
  date: "2026-11-29", description: "PAGO *VIAJE", amount: 5237,
  currency: "CLP", direction: "debit",
}
const cartola = {
  ...compra, date: "2026-12-07", description: "VIAJE USD", amount: 5.1, currency: "USD",
}
const fila = {
  transactionDate: new Date(cartola.date), description: cartola.description,
  amount: "5.1", currency: "USD", direction: "debit",
  externalId: "email:mid:anterior", bankReceivedAt: recepcion,
  reconciliation: { original: { original: compra } },
}
const otraGlosa = {
  ...fila, transactionDate: new Date(compra.date), description: "VIAJE",
  amount: "5237", currency: "CLP", reconciliation: { original: compra },
}

function restriccionesCopia(esperado: boolean, real: boolean) {
  if (esperado === real) return []
  return [esperado ? "Se duplicó la compra" : "Se omitió otra compra"]
}

test("Modelo · cada versión de la compra conserva su propia fecha, glosa e importe", () => {
  if (!isDeepStrictEqual(restriccionesCopia(true, true), [])) throw new Error("Copia válida")
  if (!isDeepStrictEqual(restriccionesCopia(true, false), ["Se duplicó la compra"]))
    throw new Error("No se detectó un duplicado")
  if (!isDeepStrictEqual(restriccionesCopia(false, true), ["Se omitió otra compra"]))
    throw new Error("No se detectó la omisión")
})

for (const [nombre, registro, fecha, datos, importe, demora, esperado] of [
  ["La copia con otro Message-ID se reconoce tras dos correcciones de fecha, glosa y moneda", fila, compra.date, compra, "5237", 120000, true],
  ["La cartola sigue siendo comparable por su propia fecha e importe", fila, cartola.date, cartola, "5.10", 0, true],
  ["La fecha contable no se mezcla con la glosa y el monto originales", fila, cartola.date, compra, "5237", 0, false],
  ["La fecha original no se mezcla con los valores de la cartola", fila, compra.date, cartola, "5.10", 0, false],
  ["Una compra posterior del mismo monto sigue siendo válida", fila, compra.date, compra, "5237", 120001, false],
  ["Si solo cambia la glosa se reconoce la original", otraGlosa, compra.date, compra, "5237", 0, true],
  ["Si solo cambia la glosa se reconoce la corregida", otraGlosa, compra.date, otraGlosa, "5237", 0, true],
  ["Un aviso sin conciliar sigue siendo comparable", { ...fila, reconciliation: null }, cartola.date, cartola, "5.10", 0, true],
] as const) {
  test(nombre, async () => {
    const { makeEmailSetupStore } = await import("./email-connection.infrastructure.ts")
    const store = makeEmailSetupStore({
      $queryRaw: async (sql: TemplateStringsArray, ...args: unknown[]) => {
        const query = sql.join("?")
        assert.match(query, /"accountId" = \?/)
        assert.match(query, /"createdAt" < \?/)
        assert.match(query, /"externalId" LIKE 'email:%'/)
        assert.match(query, /"transactionDate" = \?::date/)
        assert.match(query, /original\.\*\*\.date/)
        assert.deepEqual(args, ["cuenta", cambio, fecha, fecha])
        return [registro]
      },
    } as unknown as Prisma.TransactionClient)
    const anteriores = await store.priorNotices!("cuenta", new Date(fecha), cambio)
    const copia = possibleCopy({
      description: datos.description, currency: datos.currency, direction: datos.direction,
      amount: importe, externalId: "email:gid:nuevo", bankReceivedAt: new Date(+recepcion + demora),
    }, cambio, anteriores)
    assert.deepEqual(restriccionesCopia(esperado, copia), [])
  })
}

function restriccionesSugerencia(estado: string, guardadas: number) {
  if (estado === "reauth_required") return guardadas ? ["Se necesita reconectar"] : []
  return guardadas === 1 ? [] : ["Falta una única sugerencia"]
}

test("Modelo · el primer reintento ya puede sugerir el cambio de correo", () => {
  if (!isDeepStrictEqual(restriccionesSugerencia("error", 1), []))
    throw new Error("Se rechazó una sugerencia válida")
  if (!isDeepStrictEqual(restriccionesSugerencia("error", 0), ["Falta una única sugerencia"]))
    throw new Error("No se detectó la pérdida de la sugerencia")
  if (!isDeepStrictEqual(restriccionesSugerencia("reauth_required", 1), ["Se necesita reconectar"]))
    throw new Error("Se sugirió un buzón sin autorización")
})

for (const [nombre, estado] of [
  ["El primer reintento exitoso conserva la sugerencia", "error"],
  ["El buzón activo guarda la sugerencia", "active"],
  ["Un buzón que exige reconexión queda fuera de las sugerencias", "reauth_required"],
] as const) {
  test(nombre, async (t) => {
    const { makeEmailSourceStore } = await import("./email-connection.infrastructure.ts")
    const guardar = t.mock.fn(async ({ data }: Prisma.EmailBankLinkUpdateManyArgs) => {
      assert.deepEqual(data, { suggestedMailboxId: "destino", suggestedSince: recepcion })
    })
    const tx = {
      $queryRaw: async () => [],
      emailBankLink: {
        findFirst: async () => ({ sourceChangedAt: null, suggestedMailboxId: null }),
        updateMany: guardar,
      },
    }
    type Filtro = { id: string; userId: string; status: string | { in: string[] } }
    const store = makeEmailSourceStore({
      emailMailbox: {
        findFirst: async ({ where }: { where: Filtro }) => {
          assert.equal(where.id, "destino")
          assert.equal(where.userId, "usuario")
          const admitidos = typeof where.status === "string" ? [where.status] : where.status.in
          return admitidos.includes(estado) ? { id: "destino" } : null
        },
      },
      $transaction: async (run: (db: typeof tx) => Promise<void>) => run(tx),
    } as unknown as PrismaClient)
    await store.suggest("usuario", "vínculo", "origen", "destino", recepcion)
    assert.deepEqual(restriccionesSugerencia(estado, guardar.mock.callCount()), [])
  })
}
