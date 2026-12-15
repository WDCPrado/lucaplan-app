import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import type {
  EmailBankLinkRepository,
  EmailBankLinkWithMailbox,
  EmailMailbox,
  EmailMailboxRepository,
  EmailSourceChange,
  EmailSourceStore,
} from "../../domain/finance/email-connection.domain.ts"

const usuario = "persona"
const cambio = { linkId: "personal", fromMailboxId: "origen", toMailboxId: "destino" }
const creado = new Date("2026-07-01T00:00:00Z")

function buzon(id: string, ajustes: Partial<EmailMailbox> = {}): EmailMailbox {
  return {
    id, userId: usuario, emailAddress: `${id}@example.test`, emailProvider: "outlook",
    status: "active", createdAt: creado, deltaLink: null, subscriptionId: null,
    subscriptionExpiresAt: null, lastSyncedAt: null, lastError: null, discardedCount: 0,
    ...ajustes,
  }
}

type Escenario = {
  vinculo?: Partial<EmailBankLinkWithMailbox>
  origen?: Partial<EmailMailbox>
  destino?: Partial<EmailMailbox>
  otraCuenta?: boolean
  solicitud?: Partial<EmailSourceChange>
}

const casos: [string, Escenario, "mover" | "rechazar"][] = [
  ["Se cambia el correo de un vínculo activo sin borrar el anterior", {}, "mover"],
  ["Se puede salir de un buzón con el permiso revocado", { origen: { status: "reauth_required" } }, "mover"],
  ["El destino puede recibir avisos de otra cuenta del mismo banco", { otraCuenta: true }, "mover"],
  ["No se mueve un vínculo inexistente", { solicitud: { linkId: "inexistente" } }, "rechazar"],
  ["No se mueve el vínculo de otra persona", { vinculo: { userId: "otra" } }, "rechazar"],
  ["Un vínculo pendiente no se mueve aunque tenga banco", { vinculo: { status: "pending_setup" } }, "rechazar"],
  ["Un vínculo activo sin banco no se mueve", { vinculo: { bankId: null } }, "rechazar"],
  ["El buzón de origen debe pertenecer a la persona", { origen: { userId: "otra" } }, "rechazar"],
  ["Un cambio anterior invalida la solicitud desde el buzón antiguo", { solicitud: { fromMailboxId: "antiguo" } }, "rechazar"],
  ["El destino debe ser distinto del origen", { solicitud: { toMailboxId: "origen" } }, "rechazar"],
  ["No se mueve a un buzón inexistente", { solicitud: { toMailboxId: "inexistente" } }, "rechazar"],
  ["No se mueve al buzón de otra persona", { destino: { userId: "otra" } }, "rechazar"],
  ["El destino con permiso revocado requiere reconexión", { destino: { status: "reauth_required" } }, "rechazar"],
  ["Un buzón con error tampoco puede recibir el vínculo", { destino: { status: "error" } }, "rechazar"],
]

function preparar({ vinculo, origen, destino, otraCuenta }: Escenario) {
  const desde = buzon("origen", origen)
  const hasta = buzon("destino", destino)
  const buzones = [desde, hasta, buzon("antiguo")]
  const personal: EmailBankLinkWithMailbox = {
    id: "personal", mailboxId: desde.id, mailbox: desde, userId: usuario,
    bankProvider: "bancochile", label: "Personal", bankId: "banco-personal",
    status: "active", createdAt: creado, skippedCount: 0, lastBalanceReconciledAt: null,
    ...vinculo,
  }
  const vinculos = [personal]
  if (otraCuenta) vinculos.push({
    ...personal, id: "empresa", label: "Empresa", bankId: "banco-empresa",
    mailboxId: hasta.id, mailbox: hasta,
  })

  const movimientos: Parameters<EmailSourceStore["move"]>[] = []
  const inesperada = async (): Promise<never> => {
    throw new Error("Escritura fuera de sources.move")
  }
  const links: EmailBankLinkRepository = {
    findById: async id => vinculos.find(v => v.id === id) ?? null,
    listByUser: async id => vinculos.filter(v => v.userId === id),
    listByMailbox: async id => vinculos.filter(v => v.mailboxId === id),
    create: inesperada, update: inesperada, delete: inesperada,
  }
  const mailboxes: EmailMailboxRepository = {
    findById: async id => buzones.find(b => b.id === id) ?? null,
    listByUser: async id => buzones.filter(b => b.userId === id),
    findByAddress: async () => null,
    findBySubscriptionId: async () => null,
    listForSubscriptionRenewal: async () => [],
    create: inesperada, update: inesperada, updateIfState: inesperada, delete: inesperada,
  }
  const sources: EmailSourceStore = {
    move: async (...args) => { movimientos.push(args) },
    suggest: inesperada,
  }
  return { deps: { links, mailboxes, sources }, movimientos }
}

function restricciones(
  decision: "mover" | "rechazar",
  movimientos: Parameters<EmailSourceStore["move"]>[]
) {
  if (decision === "rechazar") return movimientos.length ? ["Se movió un vínculo rechazado"] : []
  return isDeepStrictEqual(movimientos, [[usuario, cambio]]) ? [] : ["Debe moverse una vez el vínculo solicitado"]
}

test("Modelo · cada cambio autorizado se guarda una vez y los rechazos no se guardan", () => {
  const paso: Parameters<EmailSourceStore["move"]> = [usuario, cambio]
  if (!isDeepStrictEqual(restricciones("mover", [paso]), []))
    throw new Error("Falta reconocer un cambio válido")
  if (!isDeepStrictEqual(restricciones("mover", [paso, paso]), ["Debe moverse una vez el vínculo solicitado"]))
    throw new Error("Se aceptó un cambio duplicado")
  if (!isDeepStrictEqual(restricciones("rechazar", [paso]), ["Se movió un vínculo rechazado"]))
    throw new Error("Se aceptó mover un vínculo rechazado")
})

async function ejecutarCambio(escenario: Escenario, decision: "mover" | "rechazar") {
  const { changeEmailSource } = await import("./email-source.ts")
  const { deps, movimientos } = preparar(escenario)
  const resultado = changeEmailSource(deps, usuario, { ...cambio, ...escenario.solicitud })
  if (decision === "rechazar") {
    await assert.rejects(resultado, error =>
      error instanceof Error && !(error instanceof TypeError) && error.message !== "Escritura fuera de sources.move"
    )
  } else {
    assert.equal(await resultado, undefined)
  }
  return movimientos
}

for (const [nombre, escenario, decision] of casos) {
  test(nombre, async () => {
    const movimientos = await ejecutarCambio(escenario, decision)
    assert.deepEqual(restricciones(decision, movimientos), [])
  })
}
