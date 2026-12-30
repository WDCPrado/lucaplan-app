import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import type {
  BankEmailMessage,
  EmailBankLinkWithMailbox,
  EmailMailbox,
  MailFilter,
  MailReadGuard,
} from "../../domain/finance/email-connection.domain.ts"
import type { LunaInput } from "../../domain/finance/luna-email-evidence.ts"
import type { EmailConnectionDeps } from "../finance-use-cases/email-connection-use-cases.ts"
import { readLunaEmail } from "../finance-use-cases/luna-email-reader.ts"

const ahora = new Date("2026-12-30T15:00:00Z")
const propietario = "persona-sintetica"
const pagina = { from: "2026-12-01", to: "2026-12-30", offset: 0, limit: 10 }
const casoDeUso = new URL("./notice-evidence.ts", import.meta.url)
type Pagina = typeof pagina
type Resultado = {
  items: { senderBank: string; receivedAt: string; reading: LunaInput | null }[]
  total: number
  nextOffset: number | null
  hasMore: boolean
}

async function consultar(
  deps: EmailConnectionDeps,
  userId = propietario,
  input: Pagina = pagina,
  now = ahora
): Promise<Resultado> {
  const modulo: {
    listNoticeEvidence(
      deps: EmailConnectionDeps,
      userId: string,
      page: Pagina,
      now?: Date
    ): Promise<Resultado>
  } = await import(casoDeUso.href)
  return modulo.listNoticeEvidence(deps, userId, input, now)
}

function restriccionesEvidencia(
  bancosPermitidos: string[],
  salida: Pick<Resultado, "items">,
  prohibidos: string[] = []
) {
  const violaciones: string[] = []
  if (salida.items.some((item) => !bancosPermitidos.includes(item.senderBank)))
    violaciones.push("Solo se entrega evidencia de emisores autorizados")
  const texto = JSON.stringify(salida)
  if (prohibidos.some((dato) => texto.includes(dato)))
    violaciones.push("La evidencia no revela valores ni identidades del correo")
  for (const item of salida.items) {
    if (!item.reading) continue
    const reading = item.reading as unknown as Record<string, unknown>
    const campos = Object.keys(reading)
    if (
      campos.some(
        (key) =>
          ![
            "fragment",
            "ambiguous",
            "noticeState",
            "recipientBank",
            "bank",
            "words",
            "evidence",
          ].includes(key)
      )
    )
      violaciones.push(
        "La lectura contiene solo la evidencia anonimizada de Luna"
      )
    if (
      item.reading.evidence.some((entry) =>
        Object.keys(entry).some(
          (key) => !["id", "kind", "scope", "words", "currency"].includes(key)
        )
      )
    )
      violaciones.push(
        "Los valores locales de la evidencia permanecen privados"
      )
  }
  return violaciones
}

test("Modelo · consultar evidencia conserva los emisores autorizados y oculta los valores locales", () => {
  const seguro = {
    senderBank: "Banco de Chile",
    receivedAt: ahora.toISOString(),
    reading: null,
  }
  if (
    !isDeepStrictEqual(
      restriccionesEvidencia(["Banco de Chile"], { items: [seguro] }),
      []
    )
  )
    throw new Error("El aviso admitido sin datos privados debe ser factible")
  if (
    !isDeepStrictEqual(
      restriccionesEvidencia(["Banco de Chile"], {
        items: [{ ...seguro, senderBank: "Emisor ajeno" }],
      }),
      ["Solo se entrega evidencia de emisores autorizados"]
    )
  )
    throw new Error("Un emisor ajeno debe violar el permiso")
  if (
    !isDeepStrictEqual(
      restriccionesEvidencia(
        ["Banco de Chile"],
        {
          items: [
            {
              ...seguro,
              reading: {
                bank: "bancochile",
                words: ["secreto-sintetico"],
                evidence: [],
              },
            },
          ],
        },
        ["secreto-sintetico"]
      ),
      ["La evidencia no revela valores ni identidades del correo"]
    )
  )
    throw new Error("Un dato privado debe violar la anonimización")
})

function aviso(
  id = "aviso",
  patch: Partial<BankEmailMessage> = {}
): BankEmailMessage {
  return {
    id,
    internetMessageId: `<${id}@example.test>`,
    from: "enviodigital@bancochile.cl",
    subject: "Cargo en Cuenta",
    receivedAt: new Date("2026-12-21T12:00:00Z"),
    htmlBody:
      "<p>Compra por $12.997 con cargo a Cuenta ***6789 el 21/12/2026.</p>",
    ...patch,
  }
}

function externo(id = "externo", patch: Partial<BankEmailMessage> = {}) {
  return aviso(id, {
    from: "transferencias@bci.cl",
    subject: "Notificación de abono",
    htmlBody:
      "<p>Se abonó una transferencia.</p><p>Banco destino Banco de Chile</p><p>Cuenta destino 987654321</p><p>Monto $12.997</p><p>Fecha 21/12/2026</p>",
    ...patch,
  })
}

function preparar(mensajes: BankEmailMessage[] = [aviso()]) {
  const mailbox: EmailMailbox = {
    id: "buzon-sintetico",
    userId: propietario,
    emailProvider: "gmail",
    emailAddress: "persona@example.test",
    status: "active",
    createdAt: new Date("2024-01-01T00:00:00Z"),
    deltaLink: "cursor-conservado",
    subscriptionId: null,
    subscriptionExpiresAt: null,
    lastSyncedAt: null,
    lastError: null,
    discardedCount: 0,
    readingMode: "rules",
    lunaSince: null,
    lunaContextSince: null,
    transfersSince: null,
  }
  const links: EmailBankLinkWithMailbox[] = [
    {
      id: "vinculo-sintetico",
      userId: propietario,
      mailboxId: mailbox.id,
      bankId: "banco-sintetico",
      bankProvider: "bancochile",
      label: null,
      status: "active",
      createdAt: mailbox.createdAt,
      skippedCount: 0,
      lastBalanceReconciledAt: null,
      mailbox,
    },
  ]
  const consultas: {
    mailboxId: string
    since: Date
    until: Date | undefined
    senders: string[] | undefined
    accepts: MailFilter | undefined
  }[] = []
  const cuerpos: BankEmailMessage[] = []
  const efectos: string[] = []
  let alLeer: (() => void) | undefined
  let pausado = false
  const snapshot = () =>
    links.map((link) => ({ ...link, mailbox: { ...link.mailbox } }))
  const prohibir = (nombre: string) => async () => {
    efectos.push(nombre)
    throw new Error(`La consulta de evidencia no puede ${nombre}`)
  }
  const leer = async (
    mailboxId: string,
    since: Date,
    until?: Date,
    senders?: string[],
    accepts?: MailFilter,
    guard?: MailReadGuard
  ) => {
    await guard?.()
    consultas.push({ mailboxId, since, until, senders, accepts })
    cuerpos.push(
      ...mensajes.filter(
        (message) =>
          (!senders || senders.includes(message.from)) &&
          (!accepts || accepts(message))
      )
    )
    alLeer?.()
    await guard?.()
    return mensajes
  }
  const deps = {
    mailboxes: {
      listByUser: async () => [{ ...mailbox }],
      findById: async (id: string) =>
        id === mailbox.id ? { ...mailbox } : null,
      update: prohibir("cambiar el buzón"),
      updateIfState: prohibir("cambiar su estado"),
    },
    links: {
      listByUser: async () => snapshot(),
      listByMailbox: async () => snapshot(),
      update: prohibir("cambiar el vínculo"),
    },
    mail: {
      listTransferMessages: (
        id: string,
        since: Date,
        until: Date,
        senders: string[],
        accepts: MailFilter,
        guard?: MailReadGuard
      ) => leer(id, since, until, senders, accepts, guard),
      listMessagesSince: (
        id: string,
        since: Date,
        until?: Date,
        senders?: string[],
        _progress?: unknown,
        accepts?: MailFilter,
        guard?: MailReadGuard
      ) => leer(id, since, until, senders, accepts, guard),
      runDelta: prohibir("avanzar el cursor"),
      ensureSubscription: prohibir("renovar la suscripción"),
    },
    store: {
      listActiveLinks: async () => snapshot(),
      listInstruments: async () => ({ accounts: [], buckets: [] }),
      transferAccounts: async () => () => null,
      readings: {
        pending: async () => ({ pending: [], pendingCount: 0 }),
        known: async () => new Set(),
        save: prohibir("guardar pendientes"),
        change: prohibir("cambiar permisos"),
        dismiss: prohibir("ocultar pendientes"),
      },
      upsertMovements: prohibir("crear movimientos"),
      updateBucketAmounts: prohibir("cambiar bolsillos"),
      setAccountBalance: prohibir("cambiar saldos"),
      markBankSynced: prohibir("marcar sincronizado"),
    },
    luna: { read: prohibir("llamar a Luna") },
    lunaAvailable: async () => false,
    isPaused: async () => pausado,
    notify: prohibir("enviar notificaciones"),
    categorize: prohibir("categorizar"),
    followIncome: prohibir("registrar ingresos"),
  } as unknown as EmailConnectionDeps
  return {
    deps,
    mailbox,
    links,
    consultas,
    cuerpos,
    efectos,
    alLeer(fn: () => void) {
      alLeer = fn
    },
    pausar() {
      pausado = true
    },
  }
}

const escenarios = [
  "Dado un buzón ajeno, inactivo o sin banco activo, cuando se consulta su evidencia, entonces no se abre ni se entrega ningún aviso",
  "Dado un buzón conectado, cuando se busca evidencia, entonces solo se abren avisos admitidos por cabecera y se descarta otra vez cualquier correo ajeno al devolver",
  "Dado un emisor externo conocido, cuando se consulta historia con su permiso activo, entonces se admite incluso antes de la autorización y sin permiso no se abre",
  "Dado un período por recepción en Chile, cuando se consulta evidencia, entonces se respetan medianoche, 31 días y 365 días de historia sin leer rangos inválidos",
  "Dado Luna apagada y avisos de órdenes, incompletos o sin destino propio, cuando se consulta evidencia, entonces se entrega solo la lectura anonimizada sin llamar a Luna ni cambiar datos",
  "Dado varias copias de los avisos, cuando se recorren las páginas de evidencia, entonces cada aviso cuenta una vez y la última página termina el recorrido",
  "Dado una consulta en curso, cuando se revoca el buzón, el banco o el permiso externo, entonces se descarta la evidencia antes de entregarla",
] as const

test(escenarios[0], async () => {
  for (const estado of [
    "usuario ajeno",
    "buzón ajeno",
    "vínculo ajeno",
    "reauth_required",
    "error",
    "sin banco",
    "pendiente",
    "otro buzón",
    "pausa",
  ]) {
    const f = preparar()
    if (estado === "buzón ajeno") f.mailbox.userId = "otra-persona"
    if (estado === "vínculo ajeno") f.links[0].userId = "otra-persona"
    if (estado === "reauth_required" || estado === "error")
      f.mailbox.status = estado
    if (estado === "sin banco") f.links[0].bankId = null
    if (estado === "pendiente") f.links[0].status = "pending_setup"
    if (estado === "otro buzón") f.links[0].mailboxId = "otro-buzon"
    if (estado === "pausa") f.pausar()
    const salida = await consultar(
      f.deps,
      estado === "usuario ajeno" ? "otra-persona" : propietario
    ).catch((error: unknown) => {
      if (
        !(error instanceof Error) ||
        ["TypeError", "ReferenceError"].includes(error.name) ||
        ("code" in error && error.code === "ERR_MODULE_NOT_FOUND")
      )
        throw error
      return { items: [], total: 0, hasMore: false, nextOffset: null }
    })
    assert.deepEqual(restriccionesEvidencia([], salida), [], estado)
    assert.equal(salida.total, 0, estado)
    assert.equal(f.consultas.length, 0, estado)
    assert.deepEqual(f.efectos, [], estado)
  }
})

test(escenarios[1], async () => {
  const admitido = aviso()
  const bloqueados = [
    aviso("promocion", { subject: "Promoción y descuentos" }),
    aviso("clave", { subject: "Tu código de seguridad" }),
    aviso("personal", { from: "familiar@example.test", subject: "Hola" }),
    aviso("falso", { from: "enviodigital@bancochile.cl.example.test" }),
    externo(),
  ]
  const f = preparar([admitido, ...bloqueados])
  const salida = await consultar(f.deps)
  assert.deepEqual(restriccionesEvidencia(["Banco de Chile"], salida), [])
  assert.equal(salida.total, 1)
  assert.deepEqual(
    f.cuerpos.map((message) => message.id),
    [admitido.id]
  )
  assert.ok(
    f.consultas.every(
      (consulta) => consulta.accepts && consulta.senders?.length
    )
  )
  for (const consulta of f.consultas) {
    assert.equal(consulta.accepts?.(admitido), true)
    for (const bloqueado of bloqueados)
      assert.equal(consulta.accepts?.(bloqueado), false, bloqueado.id)
  }
})

test(escenarios[2], async () => {
  for (const permiso of [null, new Date("2026-12-22T12:00:00Z")]) {
    const f = preparar([externo()])
    f.mailbox.transfersSince = permiso
    const salida = await consultar(f.deps)
    assert.deepEqual(restriccionesEvidencia(permiso ? ["BCI"] : [], salida), [])
    assert.equal(salida.total, permiso ? 1 : 0)
    assert.equal(f.cuerpos.length, permiso ? 1 : 0)
    assert.equal(
      f.consultas.some((consulta) =>
        consulta.senders?.includes("transferencias@bci.cl")
      ),
      Boolean(permiso)
    )
    if (permiso)
      assert.equal(salida.items[0].receivedAt, "2026-12-21T12:00:00.000Z")
  }
})

test(escenarios[3], async () => {
  const limites = [
    "2026-12-21T02:59:59.999Z",
    "2026-12-21T03:00:00.000Z",
    "2026-12-22T02:59:59.999Z",
    "2026-12-22T03:00:00.000Z",
  ]
  const f = preparar(
    limites.map((receivedAt, index) =>
      aviso(`limite-${index}`, { receivedAt: new Date(receivedAt) })
    )
  )
  const salida = await consultar(f.deps, propietario, {
    ...pagina,
    from: "2026-12-21",
    to: "2026-12-21",
  })
  assert.deepEqual(restriccionesEvidencia(["Banco de Chile"], salida), [])
  assert.deepEqual(
    salida.items.map((item) => item.receivedAt).sort(),
    limites.slice(1, 3)
  )
  assert.ok(
    f.consultas.every(
      (consulta) =>
        consulta.since.toISOString() === limites[1] &&
        consulta.until?.toISOString() === limites[3]
    )
  )
  const antesDeMedianoche = new Date("2026-12-30T01:00:00Z")
  const rangos = preparar([])
  for (const [from, to] of [
    ["2025-12-29", "2025-12-29"],
    ["2026-11-29", "2026-12-29"],
  ])
    await consultar(
      rangos.deps,
      propietario,
      { ...pagina, from, to },
      antesDeMedianoche
    )
  const lecturasValidas = rangos.consultas.length
  for (const [from, to] of [
    ["2025-12-28", "2025-12-28"],
    ["2026-11-28", "2026-12-29"],
    ["2026-12-30", "2026-12-30"],
    ["2026-12-22", "2026-12-21"],
  ])
    await assert.rejects(
      consultar(
        rangos.deps,
        propietario,
        { ...pagina, from, to },
        antesDeMedianoche
      )
    )
  assert.equal(rangos.consultas.length, lecturasValidas)
})

test(escenarios[4], async () => {
  const cargo = aviso("cargo", {
    htmlBody:
      "<p>Compra por $12.997 con cargo a Cuenta ***6789 el 21/12/2026.</p><p>Nombre Persona Reservada</p><p>RUT 11.111.111-1</p><p>Correo reservado@example.test</p><p>Clave secreta 864209</p>",
  })
  const orden = aviso("orden", {
    from: "serviciodetransferencias@bancochile.cl",
    subject: "Aviso de transferencia de fondos",
    htmlBody:
      "<p>Nuestro cliente ha instruido una transferencia.</p><p>Banco destino Banco de Chile</p><p>Cuenta destino 987654321</p><p>Monto $12.997</p><p>Fecha 21/12/2026</p>",
  })
  const incompleto = aviso("incompleto", {
    htmlBody: "<p>El aviso está incompleto.</p>",
  })
  const noPreparables = aviso("sin-lectura", { htmlBody: "x".repeat(160_001) })
  const f = preparar([cargo, orden, incompleto, noPreparables])
  const salida = await consultar(f.deps)
  assert.deepEqual(
    restriccionesEvidencia(["Banco de Chile"], salida, [
      "12.997",
      "12997",
      "6789",
      "987654321",
      "Persona Reservada",
      "11.111.111-1",
      "reservado@example.test",
      "864209",
      "enviodigital@",
      "cursor-conservado",
      "buzon-sintetico",
    ]),
    []
  )
  assert.equal(salida.total, 4)
  const lecturaCargo = salida.items.find(
    (item) =>
      item.reading?.evidence.some((entry) => entry.kind === "amount") &&
      item.reading.noticeState !== "order"
  )?.reading
  assert.ok(lecturaCargo?.fragment)
  let referencia: LunaInput | undefined
  await readLunaEmail(
    {
      read: async (input) => {
        referencia = input
        return null
      },
    },
    cargo,
    "bancochile",
    undefined,
    true
  )
  assert.deepEqual(lecturaCargo, referencia)
  assert.ok(salida.items.some((item) => item.reading?.noticeState === "order"))
  assert.ok(salida.items.some((item) => item.reading === null))
  assert.deepEqual(f.efectos, [])
  assert.equal(f.mailbox.deltaLink, "cursor-conservado")
  assert.equal(JSON.stringify(salida).includes('"type":"ingreso"'), false)
})

test(escenarios[5], async () => {
  const originales = Array.from({ length: 5 }, (_, i) =>
    aviso(`aviso-${i}`, { receivedAt: new Date(`2026-12-${21 + i}T12:00:00Z`) })
  )
  const f = preparar([
    ...originales,
    { ...originales[0], id: "copia-otra-carpeta" },
  ])
  const vistos: string[] = []
  for (const [offset, cantidad, siguiente] of [
    [0, 2, 2],
    [2, 2, 4],
    [4, 1, null],
  ] as const) {
    const salida = await consultar(f.deps, propietario, {
      ...pagina,
      offset,
      limit: 2,
    })
    assert.deepEqual(restriccionesEvidencia(["Banco de Chile"], salida), [])
    assert.equal(salida.total, 5)
    assert.equal(salida.items.length, cantidad)
    assert.equal(salida.nextOffset, siguiente)
    assert.equal(salida.hasMore, siguiente !== null)
    vistos.push(...salida.items.map((item) => item.receivedAt))
  }
  assert.deepEqual(
    [...vistos].sort(),
    originales.map((item) => item.receivedAt.toISOString()).sort()
  )
})

test(escenarios[6], async () => {
  await import(casoDeUso.href)
  for (const permiso of ["buzón", "banco", "externos"] as const) {
    const f = preparar([externo()])
    f.mailbox.transfersSince = new Date("2026-12-22T12:00:00Z")
    f.alLeer(() => {
      if (permiso === "buzón") f.mailbox.status = "reauth_required"
      if (permiso === "banco") f.links.splice(0)
      if (permiso === "externos") f.mailbox.transfersSince = null
    })
    await assert.rejects(
      consultar(f.deps),
      /permiso|conexi[oó]n|autoriza|banco|correo/i
    )
    assert.deepEqual(f.efectos, [])
  }
})
