import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { withLock } from "../../../shared/mutex.ts"
import type { ReadingHistory } from "../../../../lib/mailbox-reading-schemas.ts"
import type {
  BankEmailMessage,
  EmailMailbox,
  EmailBankLink,
} from "../../domain/finance/email-connection.domain.ts"
import type {
  ReadingPreference,
  StoredReading,
} from "../../domain/finance/mailbox-reading.ts"
import type { LunaInput } from "./luna-email-reader.ts"
import { readingPermissionVersion } from "./mailbox-intake.ts"
import { parseBancoChileEmail } from "./bancochile-email-map.ts"
import { Money } from "../../domain/finance/money.ts"
import {
  syncMailbox,
  type EmailConnectionDeps,
  type ResolvedEmailMovement,
} from "./email-connection-use-cases.ts"
import {
  changeMailboxReading,
  pollMailboxHistory,
  readMailboxHistory,
  historyRange,
} from "./mailbox-reading-use-cases.ts"

const ahora = new Date("2026-12-30T15:00:00Z")
const activacion = new Date("2026-12-20T15:00:00Z")
const propietario = "persona"
const correo = "gmail-personal"

function restriccionesRecuperacion(esperado: unknown, obtenido: unknown) {
  return isDeepStrictEqual(esperado, obtenido)
    ? []
    : [
        "La recuperación incumple el permiso, el período o la conservación del dinero",
      ]
}

test("Modelo · recuperar avisos exige permiso y conserva los movimientos y el cursor", () => {
  if (
    !isDeepStrictEqual(
      restriccionesRecuperacion(
        ["rechazado", "sin escrituras"],
        ["rechazado", "sin escrituras"]
      ),
      []
    )
  )
    throw new Error("El rechazo debe conservar los datos")
  if (
    !isDeepStrictEqual(
      restriccionesRecuperacion(["sin escrituras"], ["saldo modificado"]),
      [
        "La recuperación incumple el permiso, el período o la conservación del dinero",
      ]
    )
  )
    throw new Error("Una lectura no autoriza cambiar el saldo")
})

function cargo(
  id = "gasto",
  receivedAt = new Date("2026-12-21T12:00:00Z")
): BankEmailMessage {
  return {
    id,
    internetMessageId: `<${id}@example.test>`,
    from: "enviodigital@bancochile.cl",
    subject: "Cargo en Cuenta",
    receivedAt,
    htmlBody:
      "Compra por $ 12.997 con cargo a Cuenta ***6789 en COMERCIO SINTETICO el 21/12/2026 a las 09:00 hrs.",
  }
}

function abono(
  id = "abono",
  ref = "123456789",
  state: "credit" | "order" = "credit"
): BankEmailMessage {
  return {
    id,
    internetMessageId: `<${id}@example.test>`,
    from: "no-reply@mail.machbank.cl",
    subject: "Recibiste una transferencia de Persona Sintética",
    receivedAt: new Date("2026-12-21T12:00:00Z"),
    htmlBody: `${state === "credit" ? "Acabas de recibir una transferencia" : "Nuestro cliente ha instruido una transferencia"}. Fecha 21/12/2026. Banco destino Banco de Chile Cuenta destino ${ref} Monto $12.997`,
  }
}

function propuesta(input: LunaInput, kind: "expense" | "credit" = "expense") {
  return {
    kind,
    source: kind === "expense" ? "cargo_cuenta" : null,
    amount: input.evidence.find((e) => e.kind === "amount")?.id ?? null,
    date: input.evidence.find((e) => e.kind === "date")?.id ?? null,
    instrument: input.evidence.find((e) => e.kind === "account")?.id ?? null,
    cashAccount: null,
    cashAmount: null,
    paymentTarget: null,
  }
}

function preparar() {
  let mailbox: EmailMailbox = {
    id: correo,
    userId: propietario,
    emailProvider: "gmail",
    emailAddress: "persona@example.test",
    status: "active",
    createdAt: new Date("2024-01-01T00:00:00Z"),
    deltaLink: "cursor-guardado",
    subscriptionId: "sub",
    subscriptionExpiresAt: new Date("2027-01-15T00:00:00Z"),
    lastSyncedAt: activacion,
    lastError: null,
    discardedCount: 0,
    readingMode: "rules",
    lunaSince: null,
    transfersSince: null,
  }
  const links: EmailBankLink[] = [
    {
      id: "vinculo",
      userId: propietario,
      mailboxId: correo,
      bankId: "banco-chile",
      bankProvider: "bancochile",
      label: null,
      status: "active",
      createdAt: mailbox.createdAt,
      lastBalanceReconciledAt: null,
      skippedCount: 0,
    },
  ]
  const registros: StoredReading[] = []
  const movimientos = new Map<string, ResolvedEmailMovement>()
  const escritos: ResolvedEmailMovement[] = []
  const balances: string[] = []
  const cambiosCorreo: unknown[] = []
  const cambios: ReadingPreference[] = []
  const consultas: { since: Date; until: Date; senders: string[] }[] = []
  const enviados: LunaInput[] = []
  const omitidos: string[] = []
  const soloFaltantes: boolean[] = []
  let mensajes: BankEmailMessage[] = []
  let avisos = 0
  let pausa = false
  let disponible = true
  let falloLuna = false
  let duranteLuna: (() => void) | undefined
  let respuesta: (input: LunaInput) => unknown = propuesta
  const deps = {
    lunaReads: new Map(),
    mailboxes: {
      findById: async (id: string) => (id === correo ? { ...mailbox } : null),
      update: async (_id: string, patch: Partial<EmailMailbox>) => {
        cambiosCorreo.push(patch)
        mailbox = { ...mailbox, ...patch }
        return mailbox
      },
      updateIfState: async () => true,
    },
    links: {
      listByMailbox: async () => links,
      update: async () => links[0],
    },
    mail: {
      listTransferMessages: async (
        _id: string,
        since: Date,
        until: Date,
        senders: string[]
      ) => {
        consultas.push({ since, until, senders })
        return mensajes
      },
      runDelta: async () => ({ messages: mensajes, deltaLink: "cursor-nuevo" }),
      ensureSubscription: async () => null,
    },
    store: {
      listActiveLinks: async () => links,
      listInstruments: async () => ({
        accounts: [
          {
            id: "cuenta-chile",
            accountType: "checking",
            currency: "CLP",
            externalRef: "123456789",
            cardLast4: null,
          },
        ],
        buckets: [
          {
            id: "caja-chile",
            accountId: "cuenta-chile",
            kind: "cash",
            currency: "CLP",
            available: Money.fromMinor(100000, "CLP"),
            used: Money.zero("CLP"),
            limitAmount: Money.zero("CLP"),
          },
        ],
      }),
      readings: {
        change: async (
          _user: string,
          _id: string,
          _expected: ReadingPreference,
          updated: ReadingPreference
        ) => {
          cambios.push(updated)
          mailbox = { ...mailbox, ...updated }
        },
        dismiss: async (_user: string, _id: string, id: string) => {
          omitidos.push(id)
        },
        pending: async () => ({ pending: [], pendingCount: 0 }),
        known: async () =>
          new Set(
            registros
              .filter((r) => r.reason === "processed")
              .map((r) => r.messageKey)
          ),
        save: async (_user: string, _id: string, records: StoredReading[]) => {
          registros.push(...records)
          return records.filter((r) => r.reason !== "processed").length
        },
      },
      upsertMovements: async (
        _user: string,
        rows: ResolvedEmailMovement[],
        onlyMissing: boolean
      ) => {
        soloFaltantes.push(onlyMissing)
        const nuevos: string[] = []
        for (const row of rows) {
          escritos.push(row)
          if (!movimientos.has(row.externalId)) {
            movimientos.set(row.externalId, row)
            nuevos.push(row.externalId)
          } else if (!onlyMissing) movimientos.set(row.externalId, row)
        }
        return { createdExternalIds: nuevos, ambiguousExternalIds: [] }
      },
      updateBucketAmounts: async () => {
        balances.push("bolsillo")
      },
      setAccountBalance: async () => {
        balances.push("cuenta")
      },
      markBankSynced: async () => {},
    },
    luna: {
      read: async (input: LunaInput) => {
        enviados.push(input)
        duranteLuna?.()
        if (falloLuna) throw new Error("Luna no responde")
        return respuesta(input)
      },
    },
    lunaAvailable: async () => disponible,
    isPaused: async () => pausa,
    notify: async () => {
      avisos++
    },
  } as unknown as EmailConnectionDeps
  return {
    deps,
    links,
    registros,
    movimientos,
    escritos,
    balances,
    cambiosCorreo,
    cambios,
    consultas,
    enviados,
    omitidos,
    soloFaltantes,
    get mailbox() {
      return mailbox
    },
    get avisos() {
      return avisos
    },
    configurar: (patch: Partial<EmailMailbox>) => {
      mailbox = { ...mailbox, ...patch }
    },
    mensajes: (value: BankEmailMessage[]) => {
      mensajes = value
    },
    pausar: () => {
      pausa = true
    },
    noDisponible: () => {
      disponible = false
    },
    fallarLuna: () => {
      falloLuna = true
    },
    alLeer: (fn: () => void) => {
      duranteLuna = fn
    },
    responder: (fn: (input: LunaInput) => unknown) => {
      respuesta = fn
    },
  }
}

function historial(
  f: ReturnType<typeof preparar>,
  overrides: Partial<ReadingHistory> = {}
): ReadingHistory {
  return {
    mailboxId: correo,
    permissionVersion: readingPermissionVersion(f.mailbox, f.links),
    mode: "rules",
    useLuna: (overrides.mode ?? "rules") !== "rules",
    externalTransfers: overrides.scope === "transfers",
    scope: "all",
    monthOffset: 0,
    until: ahora.toISOString(),
    ...overrides,
  }
}

async function rechazo(work: () => Promise<unknown>) {
  try {
    await work()
    return "aceptado"
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return error.name
  }
}

function efectos(f: ReturnType<typeof preparar>) {
  return [
    f.enviados.length,
    f.consultas.length,
    f.escritos.length,
    f.registros.length,
    f.cambios.length,
    f.cambiosCorreo.length,
    f.omitidos.length,
  ]
}

test("Dado un correo ajeno, cuando otra persona cambia ajustes, recupera avisos u oculta pendientes, entonces se rechaza sin leer ni escribir", async () => {
  const f = preparar()
  const resultados = [
    await rechazo(() =>
      changeMailboxReading(
        f.deps,
        "otra-persona",
        { mailboxId: correo, mode: "luna" },
        ahora
      )
    ),
    await rechazo(() =>
      readMailboxHistory(f.deps, "otra-persona", historial(f), ahora)
    ),
    await rechazo(() =>
      changeMailboxReading(
        f.deps,
        "otra-persona",
        { mailboxId: correo, dismissId: "pendiente", revision: 0, permissionVersion: historial(f).permissionVersion },
        ahora
      )
    ),
  ]
  assert.deepEqual(
    restriccionesRecuperacion(
      [
        "EmailConnectionNotFoundError",
        "EmailConnectionNotFoundError",
        "EmailConnectionNotFoundError",
      ],
      resultados
    ),
    []
  )
  assert.deepEqual(efectos(f), [0, 0, 0, 0, 0, 0, 0])
})

test("Dado un correo pausado o con autorización vencida, cuando se intenta activar o recuperar, entonces se bloquea la lectura", async () => {
  for (const estado of ["pausado", "vencido"]) {
    const f = preparar()
    if (estado === "pausado") f.pausar()
    else f.configurar({ status: "reauth_required" })
    const esperado =
      estado === "pausado" ? "ReadingPausedError" : "EmailReauthRequiredError"
    assert.deepEqual(
      restriccionesRecuperacion(
        esperado,
        await rechazo(() =>
          changeMailboxReading(
            f.deps,
            propietario,
            { mailboxId: correo, mode: "luna" },
            ahora
          )
        )
      ),
      []
    )
    assert.deepEqual(
      restriccionesRecuperacion(
        esperado,
        await rechazo(() =>
          readMailboxHistory(f.deps, propietario, historial(f), ahora)
        )
      ),
      []
    )
    assert.deepEqual(efectos(f), [0, 0, 0, 0, 0, 0, 0])
  }
})

test("Dado un correo con Luna y emisores externos activos, cuando se revocan estando pausado y sin Luna disponible, entonces ambos permisos terminan sin borrar los datos", async () => {
  const f = preparar()
  f.configurar({
    readingMode: "both",
    lunaSince: activacion,
    transfersSince: activacion,
    status: "reauth_required",
  })
  f.pausar()
  f.noDisponible()
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, mode: "rules", externalTransfers: false },
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      [
        {
          readingMode: "rules",
          lunaSince: null,
          lunaContextSince: null,
          transfersSince: null,
        },
      ],
      f.cambios
    ),
    []
  )
  assert.deepEqual(
    [f.escritos.length, f.enviados.length, f.cambiosCorreo.length],
    [0, 0, 0]
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 0, 0, 0, 1, 0, 0], efectos(f)),
    []
  )
})

test("Dado un correo sin permisos especiales, cuando se activan y luego se repite la configuración o cambia entre Luna y ambos, entonces conserva el inicio y permite revocar solo un permiso", async () => {
  const f = preparar()
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, mode: "both", externalTransfers: true },
    activacion
  )
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, mode: "luna" },
    ahora
  )
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, mode: "luna", externalTransfers: true },
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      {
        readingMode: "luna",
        lunaSince: activacion,
        lunaContextSince: null,
        transfersSince: activacion,
      },
      f.cambios.at(-1)
    ),
    []
  )
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, externalTransfers: false },
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      {
        readingMode: "luna",
        lunaSince: activacion,
        lunaContextSince: null,
        transfersSince: null,
      },
      f.cambios.at(-1)
    ),
    []
  )
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, externalTransfers: true },
    ahora
  )
  assert.equal(f.mailbox.transfersSince?.getTime(), ahora.getTime())
})

test("Dado Luna no disponible, cuando se intenta activarla o recuperar con ella, entonces se rechaza antes de leer Gmail", async () => {
  const f = preparar()
  f.noDisponible()
  assert.deepEqual(
    restriccionesRecuperacion(
      "EmailSetupStateError",
      await rechazo(() =>
        changeMailboxReading(
          f.deps,
          propietario,
          { mailboxId: correo, mode: "luna" },
          ahora
        )
      )
    ),
    []
  )
  f.configurar({ readingMode: "luna", lunaSince: activacion })
  assert.deepEqual(
    restriccionesRecuperacion(
      "EmailSetupStateError",
      await rechazo(() =>
        readMailboxHistory(
          f.deps,
          propietario,
          historial(f, { mode: "luna" }),
          ahora
        )
      )
    ),
    []
  )
  assert.deepEqual(efectos(f), [0, 0, 0, 0, 0, 0, 0])
})

test("Dado Luna activa desde una hora precisa, cuando sincroniza avisos justo antes, en y después de esa hora, entonces solo envía a Luna los autorizados", async () => {
  const f = preparar()
  f.configurar({ readingMode: "both", lunaSince: activacion })
  await syncMailbox(f.deps, correo, {
    now: ahora,
    messages: [-1, 0, 1].map((delta) =>
      cargo(`limite-${delta}`, new Date(+activacion + delta))
    ),
  })
  assert.deepEqual(restriccionesRecuperacion(2, f.enviados.length), [])
  assert.equal(f.movimientos.size, 3)
  const externos = preparar()
  externos.configurar({ transfersSince: activacion })
  await syncMailbox(externos.deps, correo, {
    now: ahora,
    messages: [-1, 0, 1].map((delta) => ({
      ...abono(`externo-${delta}`),
      receivedAt: new Date(+activacion + delta),
    })),
  })
  assert.deepEqual(
    externos.registros.map((r) => r.reason),
    ["credit", "credit"]
  )
  assert.deepEqual([externos.escritos.length, externos.balances.length], [0, 0])
})

test("Dado recuperación explícita con Luna, cuando el aviso es anterior a su activación, entonces permite leerlo dentro del mes elegido sin cambiar el cursor", async () => {
  const f = preparar()
  f.configurar({ readingMode: "luna", lunaSince: activacion })
  f.mensajes([cargo("anterior", new Date("2026-12-01T12:00:00Z"))])
  await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { mode: "luna" }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      [1, 1, "cursor-guardado", 0],
      [
        f.enviados.length,
        f.movimientos.size,
        f.mailbox.deltaLink,
        f.cambiosCorreo.length,
      ]
    ),
    []
  )
  assert.deepEqual(
    restriccionesRecuperacion([1, 1, 1, 1, 0, 0, 0], efectos(f)),
    []
  )
})

test("Dado permisos de Luna y emisores externos, cuando Gmail devuelve promociones, desconocidos o cargos de un banco sin conectar, entonces ninguno llega a Luna ni genera movimientos", async () => {
  const f = preparar()
  f.configurar({
    readingMode: "luna",
    lunaSince: activacion,
    transfersSince: activacion,
  })
  f.mensajes([
    { ...cargo("promo"), subject: "Promoción de compra con tarjeta" },
    { ...cargo("seguridad"), subject: "Código de seguridad" },
    { ...cargo("desconocido"), from: "avisos@example.test" },
    {
      ...cargo("otro-banco"),
      from: "no-reply@mail.machbank.cl",
      subject: "Tu compra con MACH",
    },
  ])
  await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { mode: "luna", externalTransfers: true }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      [0, 0, 0],
      [f.enviados.length, f.escritos.length, f.registros.length]
    ),
    []
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 1, 0, 0, 0, 0, 0], efectos(f)),
    []
  )
})

test("Dado un mes autorizado, cuando Gmail devuelve avisos fuera del rango, entonces solo procesa desde el inicio incluido hasta antes del fin", async () => {
  const f = preparar()
  f.configurar({ transfersSince: activacion })
  const { since, until } = historyRange(
    historial(preparar(), { scope: "transfers" }),
    ahora
  )
  f.mensajes(
    [-1, 0, 1].flatMap((delta) => [
      { ...abono(`inicio-${delta}`), receivedAt: new Date(+since + delta) },
      { ...abono(`fin-${delta}`), receivedAt: new Date(+until + delta) },
    ])
  )
  const resultado = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { scope: "transfers" }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      [3, 3, 0, 0],
      [
        resultado.examined,
        f.registros.length,
        f.escritos.length,
        f.cambiosCorreo.length,
      ]
    ),
    []
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 1, 0, 3, 0, 0, 0], efectos(f)),
    []
  )
})

test("Dado avisos externos de abono u orden, cuando el destino coincide completo o solo por terminación, entonces distingue orden y abono y deja la terminación sin asignar sin mover dinero", async () => {
  const f = preparar()
  f.configurar({ transfersSince: activacion })
  f.mensajes([
    abono(),
    abono("orden", "123456789", "order"),
    abono("terminacion", "6789"),
    abono("otra-cuenta", "987656789"),
  ])
  await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { scope: "transfers" }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      ["credit", "order", "incomplete", "unmatched"],
      f.registros.map((r) => r.reason)
    ),
    [],
    JSON.stringify(f.registros)
  )
  assert.deepEqual(
    f.registros.slice(0, 2).map((r) => [r.last4, r.targetBank]),
    [
      ["6789", "Banco de Chile"],
      ["6789", "Banco de Chile"],
    ]
  )
  assert.deepEqual(
    [f.escritos.length, f.balances.length, f.cambiosCorreo.length, f.avisos],
    [0, 0, 0, 0]
  )
})

test("Dado permisos que cambian mientras Luna responde, cuando termina la lectura, entonces rechaza el resultado antes de guardar movimientos o pendientes", async () => {
  for (const cambio of [
    { readingMode: "rules" as const, lunaSince: null },
    { transfersSince: null },
    { lunaSince: ahora },
    { status: "reauth_required" as const },
  ]) {
    const f = preparar()
    f.configurar({
      readingMode: "luna",
      lunaSince: activacion,
      transfersSince: activacion,
    })
    f.alLeer(() => f.configurar(cambio))
    f.mensajes([cargo()])
    assert.deepEqual(
      restriccionesRecuperacion(
        "EmailSetupStateError",
        await rechazo(() =>
          readMailboxHistory(
            f.deps,
            propietario,
            historial(f, { mode: "luna", externalTransfers: true }),
            ahora
          )
        )
      ),
      []
    )
    assert.deepEqual(
      [f.escritos.length, f.registros.length, f.cambiosCorreo.length],
      [0, 0, 0]
    )
  }
})

test("Dado modo Luna sola, cuando reconoce un cargo que las reglas no entienden, entonces recupera el gasto en la cuenta conectada", async () => {
  const f = preparar()
  f.configurar({ readingMode: "luna", lunaSince: activacion })
  f.mensajes([
    {
      ...cargo(),
      htmlBody:
        "Cargo realizado\nCuenta de origen: 123456789\nMonto $12.997\nFecha 21/12/2026",
    },
  ])
  const resultado = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { mode: "luna" }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      [1, "cuenta-chile", "12997", "debit"],
      [
        resultado.created,
        f.escritos[0]?.accountId,
        f.escritos[0]?.amount.toDecimalString(),
        f.escritos[0]?.direction,
      ]
    ),
    []
  )
  assert.deepEqual(
    restriccionesRecuperacion([1, 1, 1, 1, 0, 0, 0], efectos(f)),
    []
  )
})

test("Dado un fallo de Luna, cuando ambos tiene reglas válidas conserva el gasto y cuando Luna sola no tiene respaldo conserva un pendiente", async () => {
  const hechos: unknown[] = []
  for (const mode of ["both", "luna"] as const) {
    const f = preparar()
    f.configurar({ readingMode: mode, lunaSince: activacion })
    f.fallarLuna()
    f.mensajes([cargo()])
    const resultado = await readMailboxHistory(
      f.deps,
      propietario,
      historial(f, { mode }),
      ahora
    )
    assert.deepEqual(
      restriccionesRecuperacion(
        [1, 1, mode === "both" ? 1 : 0, 1, 0, 0, 0],
        efectos(f)
      ),
      []
    )
    hechos.push([
      resultado.created,
      f.registros.map((r) => r.reason),
      f.cambiosCorreo.length,
    ])
  }
  assert.deepEqual(
    restriccionesRecuperacion(
      [
        [1, ["processed"], 0],
        [0, ["unavailable"], 0],
      ],
      hechos
    ),
    []
  )
})

test("Dado gastos existentes y faltantes, cuando repite la recuperación del mismo mes, entonces conserva el existente y agrega solo el faltante sin alertas ni cambio de cursor", async () => {
  const f = preparar()
  const existente: ResolvedEmailMovement = {
    accountId: "cuenta-chile",
    bucketId: null,
    externalId: "email:mid:<existente@example.test>",
    date: new Date("2026-12-21T00:00:00Z"),
    description: "Editado por la persona",
    amount: Money.fromMinor(12000, "CLP"),
    direction: "debit",
    isInternal: false,
  }
  f.movimientos.set(existente.externalId, existente)
  f.mensajes([cargo("existente"), cargo("faltante")])
  const primero = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f),
    ahora
  )
  const segundo = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion(
      [1, 0, 2, "Editado por la persona", "12000", true, "cursor-guardado", 0],
      [
        primero.created,
        segundo.created,
        f.movimientos.size,
        f.movimientos.get(existente.externalId)?.description,
        f.movimientos.get(existente.externalId)?.amount.toDecimalString(),
        f.soloFaltantes.every(Boolean),
        f.mailbox.deltaLink,
        f.avisos,
      ]
    ),
    []
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 2, 2, 2, 0, 0, 0], efectos(f)),
    []
  )
})

test("Dado ventanas de uno, tres o doce meses, cuando se recupera desde fin de mes, entonces los cortes son contiguos incluso en febrero y el historial completo permite más de un año", async () => {
  const fin = new Date("2026-03-31T15:00:00Z")
  const hechos = [0, 1, 2, 11].map((monthOffset) => {
    const range = historyRange(
      historial(preparar(), {
        scope: "transfers",
        until: fin.toISOString(),
        monthOffset,
      }),
      fin
    )
    return [range.since.toISOString(), range.until.toISOString()]
  })
  assert.deepEqual(
    restriccionesRecuperacion(
      [
        ["2026-02-28T15:00:00.000Z", "2026-03-31T15:00:00.000Z"],
        ["2026-01-31T15:00:00.000Z", "2026-02-28T15:00:00.000Z"],
        ["2025-12-31T15:00:00.000Z", "2026-01-31T15:00:00.000Z"],
        ["2025-03-31T15:00:00.000Z", "2025-04-30T15:00:00.000Z"],
      ],
      hechos
    ),
    []
  )
  const f = preparar()
  const viejo = cargo("antiguo", new Date("2024-12-21T12:00:00Z"))
  viejo.htmlBody = viejo.htmlBody.replace("2026", "2024")
  f.mensajes([viejo, cargo("fuera-del-mes")])
  const resultado = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { scope: "all", monthOffset: 24, sinceMonth: "2024-12" }),
    ahora
  )
  assert.deepEqual(
    [
      resultado.examined,
      resultado.created,
      f.consultas[0].since.toISOString(),
      f.cambiosCorreo.length,
    ],
    [1, 1, "2024-12-01T03:00:00.000Z", 0]
  )
  const remoto = historyRange(
    historial(preparar(), {
      scope: "all",
      monthOffset: 24,
      sinceMonth: "2024-12",
    }),
    ahora
  )
  assert.deepEqual(
    [remoto.since.toISOString(), remoto.until.toISOString()],
    ["2024-12-01T03:00:00.000Z", "2025-01-01T03:00:00.000Z"]
  )
  assert.throws(() =>
    historyRange(
      historial(preparar(), { scope: "transfers", monthOffset: 12 }),
      ahora
    )
  )
  assert.throws(() =>
    historyRange(
      historial(preparar(), {
        scope: "all",
        monthOffset: 25,
        sinceMonth: "2024-12",
      }),
      ahora
    )
  )
})

test("La ayuda del banco al pie del correo no es un rechazo de la compra", async () => {
  const equipo = preparar()
  const avisos = [
    "Si no realizaste esta compra, comunícate con nosotros",
    "Aprovecha la promoción de tu banco",
    "Nunca compartas tu clave dinámica con terceros",
    "Nunca compartas tu código de seguridad",
    "Compra rechazada",
  ].map((pie, i) => {
    const mensaje = cargo("aviso-" + i)
    return { ...mensaje, htmlBody: mensaje.htmlBody + "<br>" + pie }
  })
  const salida = await syncMailbox(equipo.deps, correo, {
    messages: avisos,
    now: ahora,
  })
  assert.deepEqual(
    restriccionesRecuperacion(
      ["CLP", "CLP", "CLP", "CLP"],
      equipo.escritos.map((row) => row.amount.currency)
    ),
    []
  )
  assert.equal(salida.created, 4)
})

test("Si la cuenta está en pesos, un monto extranjero sin conversión no interrumpe los otros gastos", async () => {
  const equipo = preparar()
  equipo.configurar({ readingMode: "luna", lunaSince: activacion })
  const extranjero = cargo("dolares")
  extranjero.htmlBody = extranjero.htmlBody.replace("$ 12.997", "USD 12.99")
  const salida = await syncMailbox(equipo.deps, correo, {
    messages: [extranjero, cargo("pesos")],
    now: ahora,
  })
  assert.deepEqual(
    restriccionesRecuperacion(
      ["CLP"],
      equipo.escritos.map((row) => row.amount.currency)
    ),
    []
  )
  assert.equal(salida.created, 1)
})

test("Con ambos lectores, la recuperación sigue solo con reglas si Luna deja de estar disponible", async () => {
  const f = preparar()
  f.configurar({ readingMode: "both", lunaSince: activacion })
  f.noDisponible()
  f.mensajes([cargo()])
  const resultado = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { mode: "both" }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 1, 1, 1, 0, 0, 0], efectos(f)),
    []
  )
  assert.equal(resultado.created, 1)
})
test("Reactivar Luna o cambiar los bancos exige confirmar de nuevo antes de continuar el historial", async () => {
  for (const cambio of [
    "reactivar",
    "vincular",
    "trasladar",
    "transferencias",
  ]) {
    const f = preparar()
    f.configurar({
      readingMode: "both",
      lunaSince: activacion,
      transfersSince: activacion,
    })
    const pedido = historial(f, { mode: "both", externalTransfers: true })
    await readMailboxHistory(f.deps, propietario, pedido, ahora)
    if (cambio === "reactivar") f.configurar({ lunaSince: ahora })
    if (cambio === "transferencias") f.configurar({ transfersSince: ahora })
    if (cambio === "trasladar") f.links[0].sourceChangedAt = ahora
    if (cambio === "vincular")
      f.links.push({
        ...f.links[0],
        id: "otro",
        bankId: "banco-bice",
        bankProvider: "bice",
      })
    f.mensajes([cargo("antiguo", new Date("2026-11-21T12:00:00Z"))])
    const resultado = await rechazo(() =>
      readMailboxHistory(
        f.deps,
        propietario,
        { ...pedido, monthOffset: 1 },
        ahora
      )
    )
    assert.deepEqual(
      restriccionesRecuperacion("EmailSetupStateError", resultado),
      []
    )
    assert.equal(f.consultas.length, 1)
    assert.equal(f.enviados.length, 0)
    assert.equal(f.escritos.length, 0)
  }
})

test("Una búsqueda lenta permite recibir otros avisos y consultar su avance sin volver a pagar por la lectura", async () => {
  const f = preparar()
  f.configurar({ readingMode: "luna", lunaSince: activacion })
  f.mensajes(Array.from({ length: 25 }, (_, i) => cargo(String(i))))
  const espera = Promise.withResolvers<void>()
  const enCurso = new Map()
  const pedido = historial(f, { mode: "luna" })
  f.responder(async (input) => {
    await espera.promise
    return propuesta(input)
  })
  const consultar = (ms: number) =>
    pollMailboxHistory(f.deps, propietario, pedido, enCurso, ms, ahora)
  const primero = await consultar(5)
  const segundo = await consultar(5)
  const libre = await withLock(`email:${propietario}`, async () => true)
  espera.resolve()
  const resultado = await consultar(5000)
  assert.deepEqual(restriccionesRecuperacion({ working: true }, primero), [])
  assert.deepEqual(restriccionesRecuperacion({ working: true }, segundo), [])
  assert.deepEqual(restriccionesRecuperacion(true, libre), [])
  assert.deepEqual(
    restriccionesRecuperacion(
      { examined: 25, pending: 0, created: 25, skipped: 0 },
      resultado
    ),
    []
  )
  assert.equal(f.consultas.length, 1)
  assert.equal(f.enviados.length, 25)
  assert.equal(f.movimientos.size, 25)
})

test("Al cambiar los permisos durante un mes largo se detiene la lectura antes de la próxima tanda", async () => {
  const f = preparar()
  f.configurar({ readingMode: "luna", lunaSince: activacion })
  f.mensajes(Array.from({ length: 25 }, (_, i) => cargo(String(i))))
  const espera = Promise.withResolvers<void>()
  const enCurso = new Map()
  const pedido = historial(f, { mode: "luna" })
  f.responder(async (input) => {
    await espera.promise
    return propuesta(input)
  })
  const consultar = () =>
    pollMailboxHistory(f.deps, propietario, pedido, enCurso, 5, ahora)
  const inicio = await consultar()
  f.configurar({ lunaSince: ahora })
  espera.resolve()
  const resultado = await rechazo(consultar)
  assert.deepEqual(restriccionesRecuperacion({ working: true }, inicio), [])
  assert.deepEqual(
    restriccionesRecuperacion("EmailSetupStateError", resultado),
    []
  )
  assert.equal(f.consultas.length, 1)
  assert.equal(f.enviados.length, 4)
  assert.equal(f.movimientos.size, 0)
})

test("Reanudar un mes pendiente después de consultar otro conserva el resultado y evita pagar dos veces", async () => {
  const f = preparar()
  f.configurar({ readingMode: "luna", lunaSince: activacion })
  f.mensajes([cargo()])
  const espera = Promise.withResolvers<void>()
  const trabajos = new Map()
  const pedido = historial(f, { mode: "luna" })
  f.responder(async (input) => {
    await espera.promise
    return propuesta(input)
  })
  let finalizado: Promise<void> | undefined
  const primero = await pollMailboxHistory(
    f.deps,
    propietario,
    pedido,
    trabajos,
    5,
    ahora,
    (done) => {
      finalizado = done
    }
  )
  espera.resolve()
  await finalizado
  await pollMailboxHistory(
    f.deps,
    propietario,
    { ...pedido, monthOffset: 1 },
    trabajos,
    5000,
    ahora
  )
  const resultado = await pollMailboxHistory(
    f.deps,
    propietario,
    pedido,
    trabajos,
    5000,
    new Date(+ahora + 3_600_000)
  )
  assert.deepEqual(restriccionesRecuperacion({ working: true }, primero), [])
  assert.deepEqual(
    restriccionesRecuperacion(
      { examined: 1, pending: 0, created: 1, skipped: 0 },
      resultado
    ),
    []
  )
  assert.equal(f.consultas.length, 2)
  assert.equal(f.enviados.length, 1)
})

test("Si el mismo cargo llega mientras Luna revisa el historial se paga una sola lectura", async () => {
  const f = preparar()
  f.configurar({ readingMode: "luna", lunaSince: activacion })
  f.mensajes([cargo()])
  const espera = Promise.withResolvers<void>()
  const leyendo = Promise.withResolvers<void>()
  f.responder(async (input) => {
    leyendo.resolve()
    await espera.promise
    return propuesta(input)
  })
  const busqueda = readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { mode: "luna" }),
    ahora
  )
  await leyendo.promise
  const vivo = withLock(`email:${propietario}`, () =>
    syncMailbox({ ...f.deps }, correo, { now: ahora, messages: [cargo()] })
  )
  await new Promise<void>((resolve) => setImmediate(resolve))
  espera.resolve()
  const resultados = await Promise.all([busqueda, vivo])
  assert.deepEqual(
    restriccionesRecuperacion(
      1,
      resultados.reduce((total, r) => total + r.created, 0)
    ),
    []
  )
  assert.equal(f.enviados.length, 1)
  assert.equal(f.movimientos.size, 1)
})

test("Desconectar un banco durante la descarga impide entregar sus avisos a Luna", async () => {
  const f = preparar()
  f.configurar({ readingMode: "both", lunaSince: activacion })
  f.deps.mail.listTransferMessages = async () => {
    f.deps.links.listByMailbox = async () => []
    f.deps.store.listActiveLinks = async () => []
    return [cargo()]
  }
  const resultado = await rechazo(() =>
    readMailboxHistory(
      f.deps,
      propietario,
      historial(f, { mode: "both" }),
      ahora
    )
  )
  assert.deepEqual(
    restriccionesRecuperacion("EmailSetupStateError", resultado),
    []
  )
  assert.deepEqual(efectos(f), [0, 0, 0, 0, 0, 0, 0])
})
test("Desconectar un banco antes de guardar descarta la respuesta de Luna", async () => {
  const f = preparar()
  f.configurar({ readingMode: "both", lunaSince: activacion })
  f.mensajes([cargo()])
  f.alLeer(() => {
    f.deps.store.listActiveLinks = async () => []
  })
  const resultado = await rechazo(() =>
    readMailboxHistory(
      f.deps,
      propietario,
      historial(f, { mode: "both" }),
      ahora
    )
  )
  assert.deepEqual(
    restriccionesRecuperacion("EmailSetupStateError", resultado),
    []
  )
  assert.deepEqual(efectos(f), [1, 1, 0, 0, 0, 0, 0])
})
test("Dado un aviso de devolución con asunto de cargo, cuando se recupera con cualquiera de los lectores, entonces queda por revisar sin descontar saldo", async () => {
  for (const mode of ["rules", "both", "luna"] as const) {
    const f = preparar()
    f.configurar({ readingMode: mode, lunaSince: mode === "rules" ? null : activacion })
    f.mensajes([{
      ...cargo(),
      htmlBody: "Reembolso de compra\nMonto: $12.997\nCuenta ***6789\nFecha 21/12/2026",
    }])
    f.responder(propuesta)
    const result = await readMailboxHistory(f.deps, propietario, historial(f, { mode }), ahora)
    assert.deepEqual(
      restriccionesRecuperacion({ examined: 1, pending: 1, created: 0, skipped: 0 }, result),
      [],
      mode
    )
    assert.equal(f.movimientos.size, 0)
    assert.equal(f.balances.length, 0)
  }
})

test("Ningún lector toma el descuento por el valor de la compra ni lo aplica al cupo", async () => {
  for (const mode of ["rules", "both", "luna"] as const) {
    for (const detalle of [
      "Descuento $5.000\nMonto de la compra $10.000",
      "Monto de la compra $10.000.\nDescuento $5.000",
      "Descuento $5.000",
    ]) {
      const f = preparar()
      f.configurar({
        readingMode: mode,
        lunaSince: mode === "rules" ? null : activacion,
      })
      f.mensajes([
        {
          ...cargo(),
          subject: "Cargo en Cuenta",
          htmlBody:
            "Compra con cargo a Cuenta ***6789\n" +
            detalle +
            "\nFecha 21/12/2026",
        },
      ])
      f.responder((input) => ({
        ...propuesta(input),
        amount:
          input.evidence.filter((row) => row.kind === "amount").at(-1)?.id ??
          null,
      }))
      const resultado = await readMailboxHistory(
        f.deps,
        propietario,
        historial(f, { mode }),
        ahora
      )
      assert.deepEqual(
        restriccionesRecuperacion(
          { examined: 1, pending: 1, created: 0, skipped: 0 },
          resultado
        ),
        []
      )
      assert.equal(f.movimientos.size, 0)
      assert.equal(f.balances.length, 0)
    }
  }
})

test("Dos copias del mismo aviso con distinto identificador de Gmail cuestan una sola lectura", async () => {
  const f = preparar()
  f.configurar({ readingMode: "both", lunaSince: activacion })
  const aviso = cargo()
  f.mensajes([aviso, { ...aviso, id: "otro" }])
  const resultado = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { mode: "both" }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion([1, 1, 1, 1, 0, 0, 0], efectos(f)),
    []
  )
  assert.equal(resultado.created, 1)
})
test("Dos avisos con la misma identidad y montos distintos se revisan sin elegir uno al azar", async () => {
  const f = preparar()
  f.configurar({ readingMode: "both", lunaSince: activacion })
  const aviso = cargo()
  f.mensajes([
    aviso,
    {
      ...aviso,
      id: "otro",
      htmlBody: aviso.htmlBody.replace("12.997", "13.997"),
    },
  ])
  const resultado = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { mode: "both" }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 1, 0, 1, 0, 0, 0], efectos(f)),
    []
  )
  assert.equal(resultado.pending, 1)
  assert.equal(f.registros[0].reason, "conflict")
})

test("Activar emisores en otra pantalla no amplía una recuperación ya confirmada", async () => {
  const f = preparar()
  f.configurar({ transfersSince: activacion })
  const resultado = await rechazo(() =>
    readMailboxHistory(
      f.deps,
      propietario,
      historial(f, { externalTransfers: false }),
      ahora
    )
  )
  assert.deepEqual(
    restriccionesRecuperacion("EmailSetupStateError", resultado),
    []
  )
  assert.deepEqual(efectos(f), [0, 0, 0, 0, 0, 0, 0])
})

test("Una recuperación confirmada solo con reglas no empieza a gastar créditos si Luna vuelve", async () => {
  const f = preparar()
  f.configurar({ readingMode: "both", lunaSince: activacion })
  f.mensajes([cargo()])
  const resultado = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { mode: "both", useLuna: false }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 1, 1, 1, 0, 0, 0], efectos(f)),
    []
  )
  assert.equal(resultado.created, 1)
})

test("A las once y media de la noche de Año Nuevo en Chile el mes actual sigue siendo diciembre", () => {
  const fin = new Date("2027-01-01T02:30:00Z")
  const rango = historyRange(
    historial(preparar(), { until: fin.toISOString(), sinceMonth: "2026-12" }),
    fin
  )
  const cortes = [rango.since.toISOString(), rango.until.toISOString()]
  assert.deepEqual(
    restriccionesRecuperacion(
      ["2026-12-01T03:00:00.000Z", "2027-01-01T02:30:00.000Z"],
      cortes
    ),
    []
  )
  assert.throws(() =>
    historyRange(
      historial(preparar(), {
        until: fin.toISOString(),
        sinceMonth: "2027-01",
      }),
      fin
    )
  )
  const invierno = new Date("2026-07-15T05:00:00Z")
  assert.equal(
    historyRange(
      historial(preparar(), {
        until: invierno.toISOString(),
        sinceMonth: "2026-07",
      }),
      invierno
    ).since.toISOString(),
    "2026-07-01T04:00:00.000Z"
  )
})

test("El Chile sin tilde y con un símbolo ilegible en el pie conserva el monto y la tarjeta", () => {
  const lectura = parseBancoChileEmail({
    ...cargo("tarjeta"),
    subject: "Compra con tarjeta de credito",
    htmlBody:
      "Te informamos que se ha realizado una compra por $1.890 con Tarjeta de Crédito ****2120 en COMERCIO PRUEBA el 21/12/2026 19:32. <br> &#987654321; &#x110000;",
  })
  const instrumento = lectura.ok ? lectura.event.instrument : null
  assert.deepEqual(
    restriccionesRecuperacion(
      { kind: "credit_card", last4: "2120" },
      instrumento
    ),
    []
  )
  if (lectura.ok) assert.equal(lectura.event.amount.toMajor(), 1890)
})

test("Si la persona corrige el aviso mientras se lee el mes, el historial no convierte ese aviso en gasto", async () => {
  const f = preparar()
  f.mensajes([cargo()])
  let corregido = false
  f.deps.store.readings!.known = async (_user, _mailbox, keys) =>
    new Set(corregido ? keys : [])
  f.deps.withBankLock = async (_user, work) => {
    corregido = true
    return work(f.deps.store)
  }
  const resultado = await readMailboxHistory(
    f.deps,
    propietario,
    historial(f),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 1, 0, 0, 0, 0, 0], efectos(f)),
    []
  )
  assert.equal(resultado.created, 0)
})

test("Si al comprobante le falta el banco y el monto, quedan ambos motivos sin guardar el texto ni la cuenta", async () => {
  const f = preparar()
  f.configurar({ transfersSince: activacion })
  const message = abono()
  f.mensajes([
    {
      ...message,
      htmlBody:
        "Acabas de recibir una transferencia. Fecha 21/12/2026. Cuenta destino 123456789.",
    },
  ])
  await readMailboxHistory(
    f.deps,
    propietario,
    historial(f, { scope: "transfers" }),
    ahora
  )
  assert.deepEqual(
    restriccionesRecuperacion([0, 1, 0, 1, 0, 0, 0], efectos(f)),
    []
  )
  assert.deepEqual(f.registros[0].issues, ["bank", "amount"])
  assert.ok(!JSON.stringify(f.registros).includes("123456789"))
})

test("Dado consentimiento del fragmento con Luna activa, cuando llegan avisos en vivo antes, justo al activar y después, entonces solo los autorizados desde ese instante incluyen frases", async () => {
  for (const desfase of [-1, 0, 1]) {
    const f = preparar()
    const consentimiento = new Date("2026-12-21T12:00:00Z")
    f.configurar({
      readingMode: "luna",
      lunaSince: activacion,
      lunaContextSince: consentimiento,
    })
    const creados = await syncMailbox(f.deps, correo, {
      now: ahora,
      messages: [
        cargo(`borde-${desfase}`, new Date(+consentimiento + desfase)),
      ],
    }).then((result) => result.created)
    assert.deepEqual(restriccionesRecuperacion(1, creados), [])
    assert.equal(f.enviados.length, 1)
    if (desfase >= 0) assert.ok(f.enviados[0].fragment?.trim(), String(desfase))
    else assert.equal(f.enviados[0].fragment, undefined)
  }
})

test("Dado el permiso separado del fragmento, cuando se configura, entonces exige Luna activa, conserva el instante al repetir y lo borra al revocarlo o apagar Luna", async () => {
  const f = preparar()
  assert.deepEqual(
    restriccionesRecuperacion(
      "EmailSetupStateError",
      await rechazo(() =>
        changeMailboxReading(
          f.deps,
          propietario,
          { mailboxId: correo, lunaContext: true },
          activacion
        )
      )
    ),
    []
  )
  assert.equal(f.cambios.length, 0)
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, mode: "both", lunaContext: true },
    activacion
  )
  assert.deepEqual(f.mailbox.lunaContextSince, activacion)
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, lunaContext: true },
    ahora
  )
  assert.deepEqual(f.mailbox.lunaContextSince, activacion)
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, lunaContext: false },
    ahora
  )
  assert.equal(f.mailbox.lunaContextSince, null)
  assert.equal(f.mailbox.readingMode, "both")
  assert.deepEqual(f.mailbox.lunaSince, activacion)
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, lunaContext: true },
    ahora
  )
  assert.deepEqual(f.mailbox.lunaContextSince, ahora)
  await changeMailboxReading(
    f.deps,
    propietario,
    { mailboxId: correo, mode: "rules" },
    new Date(+ahora + 1)
  )
  assert.equal(f.mailbox.lunaContextSince, null)
  assert.equal(f.mailbox.lunaSince, null)
  assert.equal(f.enviados.length, 0)
  assert.equal(f.escritos.length, 0)
})

async function contarSincronizacion(messages: BankEmailMessage[]) {
  const f = preparar()
  const conteos: unknown[] = []
  f.deps.countReaders = (rows) => conteos.push(...rows)
  f.configurar({ readingMode: "both", lunaSince: activacion })
  f.responder(() => ({
    kind: "conflict",
    source: null,
    amount: null,
    date: null,
    instrument: null,
    cashAccount: null,
    cashAmount: null,
    paymentTarget: null,
  }))
  await syncMailbox(f.deps, correo, { now: ahora, messages })
  return conteos
}

test("Dado reglas y Luna activas, cuando se sincronizan avisos, entonces el conteo agrupa sus lecturas, omite los correos ajenos y no contiene datos de los avisos", async () => {
  const esperado = [{ mode: "both", origin: "rules", review: true, cause: "reader_conflict", count: 2 }]
  const conteos = await contarSincronizacion([
    cargo("uno"),
    cargo("dos", new Date("2026-12-22T12:00:00Z")),
    { ...cargo("promo"), subject: "Conoce nuestros beneficios" },
  ])
  assert.deepEqual(restriccionesRecuperacion(esperado, conteos), [], JSON.stringify(conteos))
})

test("Dado un cargo que anuncia una devolución, cuando las reglas lo leen, entonces se cuenta como pendiente con ese motivo y un fallo al contar no detiene la sincronización", async () => {
  const f = preparar()
  const conteos: unknown[] = []
  f.deps.countReaders = (rows) => {
    conteos.push(...rows)
    throw new Error("Registro no disponible")
  }
  const devolucion = cargo("devolucion")
  devolucion.htmlBody += " Reembolso de compra."
  await syncMailbox(f.deps, correo, { now: ahora, messages: [devolucion] })
  const esperado = [{ mode: "rules", origin: "rules", review: true, cause: "refund", count: 1 }]
  assert.deepEqual(restriccionesRecuperacion(esperado, conteos), [], JSON.stringify(conteos))
  assert.deepEqual(f.registros.map((r) => r.issues), [["refund"]])
})
