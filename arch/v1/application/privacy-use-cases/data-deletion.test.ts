import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import type { DataDeletionRequest } from "../../domain/privacy/data-deletion.domain.ts"
import {
  cancelDataDeletion,
  requestDataDeletion,
  runDueDeletions,
  type DataDeletionDeps,
} from "./data-deletion-use-cases.ts"

const DIA = 86_400_000
const pedido = new Date("2026-12-26T02:30:00Z")

type Caso = { dias: number; cancelada: boolean; borrada: boolean }

// La cuenta se borra solo si pasaron 30 días corridos completos y nadie canceló.
function restriccionesBorrado({ dias, cancelada, borrada }: Caso) {
  const errores = []
  if (borrada && cancelada) errores.push("Borró una cuenta que se arrepintió")
  if (borrada && dias < 30) errores.push("Borró antes del plazo")
  if (!borrada && !cancelada && dias >= 30) errores.push("No cumplió el borrado prometido")
  return errores
}

test("Modelo · la cuenta se borra a los 30 días corridos, salvo que se cancele", () => {
  if (!isDeepStrictEqual(restriccionesBorrado({ dias: 30, cancelada: false, borrada: true }), []))
    throw new Error("Al día 30 corresponde borrar")
  if (!isDeepStrictEqual(restriccionesBorrado({ dias: 29, cancelada: false, borrada: true }), ["Borró antes del plazo"]))
    throw new Error("El día 29 todavía se puede cancelar")
  if (!isDeepStrictEqual(restriccionesBorrado({ dias: 31, cancelada: true, borrada: true }), ["Borró una cuenta que se arrepintió"]))
    throw new Error("Cancelar conserva los datos")
})

function escenario({ ultimoAdmin = false, falla = [] as string[] } = {}) {
  const filas: (DataDeletionRequest & { cancelada?: boolean; lista?: boolean })[] = []
  const pendiente = (userId: string) => filas.find((f) => f.userId === userId && !f.cancelada && !f.lista) ?? null
  const avisos: string[] = []
  const bajas: string[] = []
  const porRenovar: string[] = []
  const borradas: string[] = []
  const deps: DataDeletionDeps = {
    deletions: {
      findPending: async (userId) => pendiente(userId),
      request: async (userId, requestedAt, scheduledFor) => {
        const fila = { id: `s${filas.length}`, userId, requestedAt, scheduledFor }
        filas.push(fila)
        return fila
      },
      cancel: async (userId) => {
        const fila = pendiente(userId)
        if (fila) fila.cancelada = true
        return fila
      },
      listDue: async (now) => filas.filter((f) => !f.cancelada && !f.lista && f.scheduledFor <= now),
      isLastAdmin: async () => ultimoAdmin,
      erase: async ({ id, userId }) => {
        if (falla.includes(userId)) throw new Error("base ocupada")
        filas.find((f) => f.id === id)!.lista = true
        borradas.push(userId)
        return true
      },
    },
    mailer: { requested: async (userId) => { avisos.push(userId); throw new Error("sin correo") } },
    mailboxes: { listByUser: async (userId) => [{ id: `buzon-${userId}` }] as never,
      update: async (id) => { porRenovar.push(id); return {} as never } },
    mail: { deleteSubscription: async (id) => { bajas.push(id); throw new Error("sin red") } },
  }
  return { deps, filas, avisos, bajas, porRenovar, borradas }
}

async function alPasar(dias: number, cancelada: boolean): Promise<Caso> {
  const e = escenario()
  await requestDataDeletion(e.deps, "ana", pedido)
  if (cancelada) await cancelDataDeletion(e.deps, "ana")
  await runDueDeletions(e.deps, new Date(pedido.getTime() + dias * DIA))
  return { dias, cancelada, borrada: e.borradas.includes("ana") }
}

test("Pedir el borrado da 30 días corridos para arrepentirse", async () => {
  for (const cancelada of [false, true])
    for (const dias of [0, 1, 29, 30 - 1 / DIA, 30, 31, 90]) {
      const caso = await alPasar(dias, cancelada)
      assert.deepEqual(restriccionesBorrado(caso), [], JSON.stringify(caso))
    }
})

test("Pedirlo dos veces conserva la primera fecha y avisa una sola vez, aunque el correo falle", async () => {
  const e = escenario()
  await requestDataDeletion(e.deps, "ana", pedido)
  const segunda = await requestDataDeletion(e.deps, "ana", new Date(pedido.getTime() + 5 * DIA))
  const fecha = segunda.scheduledFor.toISOString()
  assert.equal(fecha, "2027-01-25T02:30:00.000Z")
  assert.deepEqual(e.avisos, ["ana"])
})

test("La única persona que administra no puede dejar Luca Plan sin administración", async () => {
  const e = escenario({ ultimoAdmin: true })
  await assert.rejects(requestDataDeletion(e.deps, "ana", pedido), /Nombra a otra/)
  assert.equal(e.filas.length, 0)
})

test("Cancelar sin una solicitud pendiente se avisa", async () => {
  await assert.rejects(cancelDataDeletion(escenario().deps, "ana"), /No hay una solicitud/)
})

test("Si una cuenta no se puede borrar, las demás sí y ella se reintenta", async () => {
  const falla = ["ana"]
  const e = escenario({ falla })
  for (const persona of ["ana", "luis"]) await requestDataDeletion(e.deps, persona, pedido)
  const vencido = new Date(pedido.getTime() + 30 * DIA)
  assert.deepEqual(await runDueDeletions(e.deps, vencido), { deleted: 1, failed: 1 })
  assert.deepEqual(e.porRenovar, ["buzon-ana"], "la cuenta que sigue viva recupera sus avisos")
  falla.pop()
  assert.deepEqual(await runDueDeletions(e.deps, vencido), { deleted: 1, failed: 0 })
  assert.deepEqual(e.borradas, ["luis", "ana"])
  assert.deepEqual(new Set(e.bajas), new Set(["buzon-ana", "buzon-luis"]))
})
