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

function restriccionesAvisos(esperado: boolean, activo: boolean) {
  return esperado === activo ? [] : ["El estado de los avisos no coincide con la suscripción"]
}

test("Modelo · solo una suscripción vigente y configurada tiene avisos activos", () => {
  if (!isDeepStrictEqual(restriccionesAvisos(true, true), []))
    throw new Error("Se ocultó una suscripción activa")
  if (!isDeepStrictEqual(restriccionesAvisos(false, true), ["El estado de los avisos no coincide con la suscripción"]))
    throw new Error("Se mostró una suscripción vencida")
})

async function avisosActivos(ms: number, configurado: boolean, status: EmailMailbox["status"]) {
  const { getEmailConnectionView } = await import("./email-connection-use-cases.ts")
  const { deps } = preparar({
    origen: {
      emailProvider: "gmail", subscriptionId: "gmail:origen", status,
      subscriptionExpiresAt: new Date(+creado + ms),
    },
    vinculo: { bankId: null },
  })
  const view = await getEmailConnectionView({
    ...deps,
    store: { listInstruments: async () => ({ accounts: [], buckets: [] }) },
    webhookConfigured: provider => provider === "gmail" && configurado,
  }, usuario)
  return view.mailboxes[0].webhookActive
}

for (const [nombre, ms, configurado, estado, esperado] of [
  ["Un milisegundo antes del vencimiento los avisos siguen activos", 1, true, "active", true],
  ["Los avisos dejan de estar activos al vencer", 0, true, "active", false],
  ["Una suscripción vencida queda inactiva", -1, true, "active", false],
  ["Quitar Pub/Sub desactiva los avisos aunque quede un identificador", 1, false, "active", false],
  ["Una autorización revocada no muestra avisos activos", 1, true, "reauth_required", false],
] as const) {
  test(nombre, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: +creado })
    assert.deepEqual(restriccionesAvisos(esperado, await avisosActivos(ms, configurado, estado)), [])
  })
}

type Corte = { id: string; cortes: (string | null)[] }

function restriccionesConfirmado(cuentas: Corte[], conexion: string | null, vistas: { id: string; confirmedAt: string | null }[]) {
  return cuentas.flatMap(({ id, cortes }) => {
    const fechas = cortes.map(c => c ?? conexion).filter(c => c !== null).sort()
    return vistas.find(v => v.id === id)?.confirmedAt === (fechas[0] ?? null)
      ? [] : [`${id}: la fecha es la del corte confirmado más antiguo`]
  })
}

test("Modelo · el saldo se confirma en el corte del banco o, sin él, al conectar", () => {
  const cuentas = [{ id: "cc", cortes: ["2026-12-20", null] }]
  if (!isDeepStrictEqual(restriccionesConfirmado(cuentas, "2026-12-01", [{ id: "cc", confirmedAt: "2026-12-01" }]), []))
    throw new Error("Se rechazó el corte más antiguo")
  if (!isDeepStrictEqual(restriccionesConfirmado(cuentas, "2026-12-01", [{ id: "cc", confirmedAt: "2026-12-20" }]),
    ["cc: la fecha es la del corte confirmado más antiguo"])) throw new Error("Se aceptó un cupo sin confirmar")
})

const CUENTAS: Corte[] = [
  { id: "corriente", cortes: ["2026-12-20T12:00:00.000Z", "2026-12-20T12:00:00.000Z"] },
  { id: "credito", cortes: ["2026-12-20T12:00:00.000Z", null] },
  { id: "sin-saldos", cortes: [] },
]

async function tarjetasDeConectar(conexion: string | null) {
  const { getEmailConnectionView } = await import("./email-connection-use-cases.ts")
  const { deps } = preparar({ vinculo: { lastBalanceReconciledAt: conexion ? new Date(conexion) : null } })
  const accounts = [
    { id: "corriente", accountType: "checking", externalRef: "12345001", cardLast4: "8900" },
    { id: "credito", accountType: "credit_card", externalRef: "", cardLast4: "2120" },
    { id: "sin-saldos", accountType: "checking", externalRef: "00987654", cardLast4: null },
  ]
  const buckets = CUENTAS.flatMap(({ id, cortes }) =>
    cortes.map(c => ({ accountId: id, reconciledAt: c ? new Date(c) : null })))
  const view = await getEmailConnectionView({
    ...deps,
    store: { listInstruments: async () => ({ accounts, buckets }) as never },
    webhookConfigured: () => false,
  }, usuario)
  return view.mailboxes[0].banks[0].cards
}

test("Conectar muestra cada tarjeta con sus últimos cuatro dígitos y la fecha de su saldo confirmado", async () => {
  const conexion = "2026-12-01T12:00:00.000Z"
  const cards = await tarjetasDeConectar(conexion)
  assert.deepEqual(restriccionesConfirmado(CUENTAS, conexion, cards), [])
  assert.deepEqual(cards.map(c => c.last4), ["8900", "2120", "7654"])
  assert.deepEqual(restriccionesConfirmado(CUENTAS, null, await tarjetasDeConectar(null)), [])
})

type Numero = { tipo: string; provider: string; ref: string; cardLast4: string | null }

function restriccionesNumero(n: Numero, clase: string): string[] {
  const esTarjeta = n.tipo === "credit_card" ||
    (n.tipo === "checking" && n.cardLast4 !== null &&
      (n.ref === "" || n.ref.slice(-n.cardLast4.length) !== n.cardLast4 || (n.provider === "machbank" && n.ref.length === 4)))
  return clase === (esTarjeta ? "card" : "account") ? [] : ["solo es de tarjeta el número que vino de una tarjeta"]
}

test("Modelo · el número de cuenta no se presenta como el de una tarjeta", () => {
  const corriente = { tipo: "checking", provider: "bancochile", ref: "8900", cardLast4: "8900" }
  if (!isDeepStrictEqual(restriccionesNumero(corriente, "account"), [])) throw new Error("Se rechazó una cuenta corriente")
  if (!isDeepStrictEqual(restriccionesNumero(corriente, "card"), ["solo es de tarjeta el número que vino de una tarjeta"]))
    throw new Error("Se aceptó una cuenta como tarjeta")
})

test("Cada número se identifica como cuenta o tarjeta según de dónde vino", async () => {
  const { digitsKind } = await import("./email-source.ts")
  const clase = (n: Numero) => digitsKind({ accountType: n.tipo, provider: n.provider, externalRef: n.ref, cardLast4: n.cardLast4 })
  const casos: Numero[] = [
    { tipo: "checking", provider: "bancochile", ref: "8900", cardLast4: "8900" },
    { tipo: "checking", provider: "bancochile", ref: "001234568900", cardLast4: "8900" },
    { tipo: "checking", provider: "bancochile", ref: "001234568900", cardLast4: "4821" },
    { tipo: "checking", provider: "bancochile", ref: "001234568900", cardLast4: null },
    { tipo: "checking", provider: "machbank", ref: "7683", cardLast4: "7683" },
    { tipo: "checking", provider: "machbank", ref: "777012347683", cardLast4: "7683" },
    { tipo: "checking", provider: "manual", ref: "", cardLast4: "1234" },
    { tipo: "credit_card", provider: "bancochile", ref: "2120", cardLast4: "2120" },
    { tipo: "savings", provider: "manual", ref: "", cardLast4: "3056" },
  ]
  assert.deepEqual(restriccionesNumero(casos[0], clase(casos[0])), [])
  for (const n of casos) assert.deepEqual(restriccionesNumero(n, clase(n)), [], JSON.stringify(n))
})
