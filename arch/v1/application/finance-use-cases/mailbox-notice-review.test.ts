import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import type { NoticeReview } from "../../../../lib/mailbox-reading-schemas.ts"
import {
  EmailSetupStateError,
  type BankEmailMessage,
  type EmailBankLink,
  type EmailMailbox,
} from "../../domain/finance/email-connection.domain.ts"
import type { PendingReading } from "../../domain/finance/mailbox-reading.ts"
import { Money } from "../../domain/finance/money.ts"
import type { NoticeReviewDetails } from "../../domain/finance/notice-review.ts"
import type { EmailConnectionDeps } from "./email-connection-use-cases.ts"
import type { LunaInput } from "./luna-email-reader.ts"
import { readingPermissionVersion } from "./mailbox-intake.ts"
import { reviewMailboxNotice } from "./mailbox-notice-review.ts"

type Efectos = {
  rejected: boolean
  mail: number
  luna: number
  corrections: number
  money: number
}

function restriccionesRevision(
  input: {
    action: NoticeReview["action"]
    blocked: boolean
    interrupted?: boolean
  },
  result: Efectos | { effects: Efectos } | { effects: Efectos }[]
) {
  const selected = Array.isArray(result)
    ? (result.find((r) => !r.effects.rejected) ?? result[0])
    : result
  const output = "effects" in selected ? selected.effects : selected
  const issues: string[] = []
  if (output.money) issues.push("Revisar un aviso nunca mueve dinero")
  if (
    input.blocked &&
    (!output.rejected || output.mail || output.luna || output.corrections)
  )
    issues.push("Sin permiso vigente no se relee ni corrige el aviso")
  if (!input.blocked && !input.interrupted && output.rejected)
    issues.push("Una revisión autorizada debe poder completarse")
  if (input.interrupted && (!output.rejected || output.corrections))
    issues.push(
      "Si se retira el permiso durante la lectura se descarta el resultado"
    )
  if (input.action !== "correct" && output.corrections)
    issues.push("Una propuesta no reemplaza la corrección guardada")
  if (input.action !== "retry" && output.luna)
    issues.push("Luna solo lee ante un reintento autorizado")
  if (!input.blocked && input.action === "correct" && output.corrections !== 1)
    issues.push("La corrección guarda una sola revisión")
  return issues
}

test("Modelo · revisar exige permiso vigente y corregir conserva los saldos", () => {
  if (
    !isDeepStrictEqual(
      restriccionesRevision(
        { action: "inspect", blocked: false },
        { rejected: false, mail: 1, luna: 0, corrections: 0, money: 0 }
      ),
      []
    )
  )
    throw new Error("La consulta resuelta a mano debe ser válida")
  if (
    !isDeepStrictEqual(
      restriccionesRevision(
        { action: "retry", blocked: true },
        { rejected: true, mail: 1, luna: 0, corrections: 0, money: 1 }
      ),
      [
        "Revisar un aviso nunca mueve dinero",
        "Sin permiso vigente no se relee ni corrige el aviso",
      ]
    )
  )
    throw new Error(
      "El modelo debe detectar la lectura sin permiso y el cambio de saldo"
    )
  if (
    !isDeepStrictEqual(
      restriccionesRevision(
        { action: "correct", blocked: false },
        { rejected: false, mail: 0, luna: 0, corrections: 1, money: 0 }
      ),
      []
    )
  )
    throw new Error("Una corrección sin mover plata debe ser válida")
})

const usuario = "persona-ficticia"
const buzon = "buzon-ficticio"
const fecha = new Date("2026-12-21T12:00:00Z")
const inicio = new Date("2026-12-01T12:00:00Z")
const aviso: BankEmailMessage = {
  id: "id-proveedor-privado",
  internetMessageId: "<aviso-privado@example.test>",
  from: "no-reply@mail.machbank.cl",
  subject: "Recibiste una transferencia de Persona Ficticia",
  receivedAt: fecha,
  htmlBody:
    "Acabas de recibir una transferencia. Fecha 21/12/2026. Banco destino Banco de Chile Cuenta destino 123456789 Monto $19.827 DATOS PRIVADOS DEL MENSAJE",
}

function propuesta(input: LunaInput) {
  return {
    kind: "credit",
    source: null,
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
    id: buzon,
    userId: usuario,
    emailProvider: "gmail",
    emailAddress: "persona-ficticia@example.test",
    status: "active",
    createdAt: inicio,
    deltaLink: "cursor-privado",
    subscriptionId: null,
    subscriptionExpiresAt: null,
    lastSyncedAt: inicio,
    lastError: null,
    discardedCount: 0,
    readingMode: "both",
    lunaSince: inicio,
    transfersSince: inicio,
  }
  const links: EmailBankLink[] = [
    {
      id: "vinculo-chile",
      userId: usuario,
      mailboxId: buzon,
      bankId: "banco-chile",
      bankProvider: "bancochile",
      label: null,
      status: "active",
      createdAt: inicio,
      lastBalanceReconciledAt: null,
      skippedCount: 0,
    },
  ]
  let pending: PendingReading = {
    id: "pendiente",
    revision: 3,
    correctedAccountId: null,
    messageKey: createHash("sha256")
      .update("<aviso-privado@example.test>")
      .digest("hex"),
    reason: "incomplete",
    senderBank: "MACHBANK",
    receivedAt: fecha,
  }
  let messages = [{ ...aviso }]
  let paused = false
  let afterFetch: (() => void) | undefined
  let duringLuna: (() => void) | undefined
  let reply: (input: LunaInput) => unknown = propuesta
  const queries: {
    mailboxId: string
    since: Date
    until: Date
    senders: string[]
  }[] = []
  const luna: LunaInput[] = []
  const writes: unknown[][] = []
  const money: string[] = []
  const instruments = new Map([
    [
      "banco-chile",
      [
        {
          id: "cuenta-chile",
          accountType: "checking",
          currency: "CLP",
          externalRef: "123456789",
          cardLast4: null,
        },
      ],
    ],
    [
      "banco-ajeno",
      [
        {
          id: "cuenta-ajena",
          accountType: "checking",
          currency: "CLP",
          externalRef: "987654321",
          cardLast4: null,
        },
      ],
    ],
  ])
  const deps = {
    mailboxes: {
      findById: async (id: string) => (id === buzon ? { ...mailbox } : null),
    },
    links: { listByMailbox: async () => links.map((l) => ({ ...l })) },
    mail: {
      listTransferMessages: async (
        mailboxId: string,
        since: Date,
        until: Date,
        senders: string[]
      ) => {
        queries.push({ mailboxId, since, until, senders })
        afterFetch?.()
        return messages
      },
    },
    store: {
      listActiveLinks: async () => links.map((l) => ({ ...l })),
      listInstruments: async (id: string) => ({
        accounts: instruments.get(id) ?? [],
        buckets: [],
      }),
      readings: {
        getPending: async (userId: string, mailboxId: string, id: string) =>
          userId === usuario && mailboxId === buzon && id === pending.id
            ? { ...pending }
            : null,
        correct: async (
          userId: string,
          mailboxId: string,
          id: string,
          revision: number,
          correction: {
            correctedAccountId: string
            targetBank: string
            last4: string
            amount: string
            currency: string
            date: Date
          }
        ) => {
          if (
            userId !== usuario ||
            mailboxId !== buzon ||
            id !== pending.id ||
            revision !== pending.revision
          )
            throw new EmailSetupStateError("El aviso cambió")
          writes.push([userId, mailboxId, id, revision, correction])
          pending = {
            ...pending,
            ...correction,
            revision: pending.revision + 1,
          }
        },
        save: async () => {
          money.push("guardar lectura")
          return 0
        },
      },
      upsertMovements: async () => {
        money.push("movimiento")
        return { createdExternalIds: [], ambiguousExternalIds: [] }
      },
      updateBucketAmounts: async () => {
        money.push("bolsillo")
      },
      setAccountBalance: async () => {
        money.push("saldo")
      },
      markBankSynced: async () => {
        money.push("sincronización")
      },
    },
    luna: {
      read: async (input: LunaInput) => {
        luna.push(input)
        duringLuna?.()
        return reply(input)
      },
    },
    lunaAvailable: async () => true,
    isPaused: async () => paused,
  } as unknown as EmailConnectionDeps
  return {
    deps,
    links,
    queries,
    luna,
    writes,
    money,
    instruments,
    get mailbox() {
      return mailbox
    },
    get pending() {
      return pending
    },
    configure: (value: Partial<EmailMailbox>) => {
      mailbox = { ...mailbox, ...value }
    },
    record: (value: Partial<PendingReading>) => {
      pending = { ...pending, ...value }
    },
    messages: (value: BankEmailMessage[]) => {
      messages = value
    },
    pause: () => {
      paused = true
    },
    onFetch: (fn: () => void) => {
      afterFetch = fn
    },
    onLuna: (fn: () => void) => {
      duringLuna = fn
    },
    reply: (fn: (input: LunaInput) => unknown) => {
      reply = fn
    },
  }
}

type Fixture = ReturnType<typeof preparar>
function pedido(
  f: Fixture,
  action: "inspect" | "retry" = "inspect"
): NoticeReview {
  return {
    mailboxId: buzon,
    noticeId: f.pending.id,
    revision: f.pending.revision,
    permissionVersion: readingPermissionVersion(f.mailbox, f.links),
    action,
  }
}
function correccion(f: Fixture, accountId = "cuenta-chile"): NoticeReview {
  return {
    ...pedido(f),
    action: "correct",
    accountId,
    date: "2026-12-21",
    amount: 19827,
    currency: "CLP",
  }
}
async function ejecutar(f: Fixture, input: NoticeReview, userId = usuario) {
  let result: NoticeReviewDetails | { ok: true } | undefined
  let error: Error | undefined
  try {
    result = await reviewMailboxNotice(f.deps, userId, input)
  } catch (caught) {
    if (!(caught instanceof Error)) throw caught
    error = caught
  }
  return {
    result,
    error,
    effects: {
      rejected: !!error,
      mail: f.queries.length,
      luna: f.luna.length,
      corrections: f.writes.length,
      money: f.money.length,
    },
  }
}
function detalles(
  result: Awaited<ReturnType<typeof ejecutar>>
): NoticeReviewDetails {
  if (!result.result || !("suggestion" in result.result))
    throw result.error ?? new Error("Falta el detalle del aviso")
  return result.result
}

test("Dado un buzón o aviso de otra persona, cuando se intenta revisar o corregir, entonces se rechaza antes de leer el correo o guardar", async () => {
  for (const scope of ["usuario", "buzon", "aviso"] as const) {
    const f = preparar()
    const input =
      scope === "aviso"
        ? { ...pedido(f), noticeId: "aviso-ajeno" }
        : scope === "buzon"
          ? { ...correccion(f), mailboxId: "otro-buzon" }
          : pedido(f, "retry")
    const result = await ejecutar(
      f,
      input,
      scope === "usuario" ? "otra-persona" : usuario
    )
    assert.deepEqual(
      restriccionesRevision({ action: input.action, blocked: true }, result),
      []
    )
    assert.equal(result.error?.name, "EmailConnectionNotFoundError")
  }
})

test("Dado una revisión o permiso que cambió, cuando se usa la selección anterior, entonces se rechaza; bordes de revisión anterior, vigente y posterior", async () => {
  for (const offset of [-1, 0, 1]) {
    const f = preparar()
    const result = await ejecutar(f, {
      ...pedido(f),
      revision: f.pending.revision + offset,
    })
    assert.deepEqual(
      restriccionesRevision(
        { action: "inspect", blocked: offset !== 0 },
        result
      ),
      []
    )
    if (offset !== 0) assert.equal(result.error?.name, "EmailSetupStateError")
  }
  const f = preparar(),
    input = pedido(f)
  f.configure({ lunaSince: new Date(+inicio + 1) })
  const result = await ejecutar(f, input)
  assert.deepEqual(
    restriccionesRevision({ action: "inspect", blocked: true }, result),
    []
  )
  assert.equal(result.error?.name, "EmailSetupStateError")
})

test("Dado lectura pausada o correo revocado, cuando se consulta, reintenta o corrige un aviso, entonces se bloquea sin leer ni guardar", async () => {
  for (const state of ["pausado", "revocado"])
    for (const action of ["inspect", "retry", "correct"] as const) {
      const f = preparar()
      if (state === "pausado") f.pause()
      else f.configure({ status: "reauth_required" })
      const result = await ejecutar(
        f,
        action === "correct" ? correccion(f) : pedido(f, action)
      )
      assert.deepEqual(
        restriccionesRevision({ action, blocked: true }, result),
        []
      )
      assert.equal(
        result.error?.name,
        state === "pausado" ? "ReadingPausedError" : "EmailReauthRequiredError"
      )
    }
})

test("Dado Luna o emisores externos sin autorizar, cuando se reintenta con Luna o se relee ese emisor, entonces se rechaza sin ampliar el permiso", async () => {
  for (const permission of ["Luna", "externos"]) {
    const f = preparar()
    if (permission === "Luna")
      f.configure({ readingMode: "rules", lunaSince: null })
    else f.configure({ transfersSince: null })
    const action = permission === "Luna" ? "retry" : "inspect"
    const result = await ejecutar(f, pedido(f, action))
    assert.deepEqual(
      restriccionesRevision({ action, blocked: true }, result),
      []
    )
    assert.equal(result.error?.name, "EmailSetupStateError")
  }
})

test("Dado un aviso pendiente, cuando se inspecciona entre otros correos, entonces solo relee su huella, fecha y emisor sin usar Luna ni exponer el mensaje o cuentas completas", async () => {
  const f = preparar()
  f.messages([
    {
      ...aviso,
      internetMessageId: "<otro@example.test>",
      htmlBody: aviso.htmlBody.replace("19.827", "99.999"),
    },
    { ...aviso },
  ])
  f.links.push(
    ...["otra-persona", "otro-buzon", "pendiente"].map((scope, index) => ({
      ...f.links[0],
      id: `vinculo-ajeno-${index}`,
      bankId: "banco-ajeno",
      userId: scope === "otra-persona" ? scope : usuario,
      mailboxId: scope === "otro-buzon" ? scope : buzon,
      status:
        scope === "pendiente"
          ? ("pending_setup" as const)
          : ("active" as const),
    }))
  )
  const result = await ejecutar(f, pedido(f))
  assert.deepEqual(
    restriccionesRevision({ action: "inspect", blocked: false }, result),
    []
  )
  const detail = detalles(result)
  assert.deepEqual(detail.suggestion, {
    accountId: "cuenta-chile",
    amount: 19827,
    date: "2026-12-21",
    currency: "CLP",
    kind: "credit",
  })
  assert.deepEqual(
    detail.accounts.map((a) => [a.id, a.last4]),
    [["cuenta-chile", "6789"]]
  )
  assert.equal(f.queries.length, 1)
  assert.equal(f.queries[0].mailboxId, buzon)
  assert.ok(f.queries[0].since <= fecha && fecha < f.queries[0].until)
  assert.ok(f.queries[0].senders.includes(aviso.from))
  assert.ok(
    f.queries[0].senders.every((sender) =>
      [
        "no-reply@mail.machbank.cl",
        "contacto@mail.machbank.cl",
        "contacto@mail.somosmach.com",
        "noreply@somosmach.com",
      ].includes(sender)
    )
  )
  for (const privateValue of [
    aviso.htmlBody,
    aviso.subject,
    aviso.id,
    aviso.internetMessageId!,
    "123456789",
    f.mailbox.emailAddress,
    f.pending.messageKey,
    "cursor-privado",
  ])
    assert.ok(!JSON.stringify(detail).includes(privateValue), privateValue)
})

test("Dado un correo desaparecido o con identidad, fecha o emisor distintos, cuando se revisa, entonces informa que no se encontró y no interpreta el cuerpo ajeno", async () => {
  for (const variant of ["desaparecido", "huella", "fecha", "emisor"]) {
    const f = preparar()
    f.messages(
      variant === "desaparecido"
        ? []
        : [
            {
              ...aviso,
              ...(variant === "huella"
                ? { internetMessageId: "<otro@example.test>" }
                : variant === "fecha"
                  ? { receivedAt: new Date(+fecha + 86400000) }
                  : { from: "transferencias@bci.cl" }),
            },
          ]
    )
    const result = await ejecutar(f, pedido(f))
    assert.deepEqual(
      restriccionesRevision({ action: "inspect", blocked: false }, result),
      []
    )
    assert.ok(detalles(result).issues.includes("not_found"), variant)
    assert.equal(detalles(result).suggestion, null)
  }
})

test("Dado ambos lectores autorizados, cuando Luna reintenta el aviso, entonces entrega una propuesta validada sin guardar movimientos ni cambiar la corrección", async () => {
  for (const state of ["válida", "sin evidencia", "caída"]) {
    const f = preparar()
    if (state === "sin evidencia")
      f.reply((input) => ({
        ...propuesta(input),
        amount: "evidencia-inexistente",
      }))
    if (state === "caída")
      f.reply(() => {
        throw new Error("Luna no responde")
      })
    const result = await ejecutar(f, pedido(f, "retry"))
    assert.deepEqual(
      restriccionesRevision({ action: "retry", blocked: false }, result),
      []
    )
    assert.equal(f.luna.length, 1)
    assert.equal(f.writes.length, 0)
    assert.deepEqual(
      detalles(result).suggestion,
      state === "válida"
        ? {
            accountId: "cuenta-chile",
            amount: 19827,
            date: "2026-12-21",
            currency: "CLP",
            kind: "credit",
          }
        : null
    )
    if (state !== "válida") assert.ok(detalles(result).issues.length > 0)
    for (const value of [
      "123456789",
      "19827",
      "2026-12-21",
      "Persona Ficticia",
      "DATOS PRIVADOS",
    ])
      assert.ok(!JSON.stringify(f.luna).includes(value))
  }
})

test("Dado reglas y Luna que discrepan entre orden y abono, cuando se reintenta con ambos lectores, entonces conserva el conflicto sin proponer un abono", async () => {
  const f = preparar()
  f.reply((input) => ({ ...propuesta(input), kind: "order" }))
  const result = await ejecutar(f, pedido(f, "retry"))
  assert.deepEqual(
    restriccionesRevision({ action: "retry", blocked: false }, result),
    []
  )
  assert.equal(detalles(result).suggestion, null)
  assert.ok(
    detalles(result).issues.some((issue) =>
      ["reader_conflict", "reader_kind"].includes(issue)
    )
  )
})

test("Dado una cuenta activa del buzón, cuando se corrige el aviso, entonces guarda solo cuenta, fecha y monto por revisión sin releer ni mover saldos", async () => {
  const f = preparar()
  const result = await ejecutar(f, correccion(f))
  assert.deepEqual(
    restriccionesRevision({ action: "correct", blocked: false }, result),
    []
  )
  assert.deepEqual(result.result, { ok: true })
  assert.deepEqual(f.writes, [
    [
      usuario,
      buzon,
      "pendiente",
      3,
      {
        correctedAccountId: "cuenta-chile",
        targetBank: "Banco de Chile",
        last4: "6789",
        amount: "19827",
        currency: "CLP",
        date: new Date("2026-12-21T00:00:00Z"),
      },
    ],
  ])
  assert.equal(f.queries.length, 0)
})

test("Dado una cuenta de otro buzón, otro dueño, sin activar o de otra moneda, cuando se elige al corregir, entonces se rechaza la corrección", async () => {
  for (const scope of ["buzon", "usuario", "inactiva", "moneda"]) {
    const f = preparar()
    f.links.push({
      ...f.links[0],
      id: "vinculo-ajeno",
      bankId: "banco-ajeno",
      mailboxId: scope === "buzon" ? "otro-buzon" : buzon,
      userId: scope === "usuario" ? "otra-persona" : usuario,
      status: scope === "inactiva" ? "pending_setup" : "active",
    })
    const input = correccion(
      f,
      scope === "moneda" ? "cuenta-chile" : "cuenta-ajena"
    )
    const result = await ejecutar(
      f,
      scope === "moneda"
        ? {
            ...input,
            action: "correct",
            accountId: "cuenta-chile",
            date: "2026-12-21",
            amount: 19.87,
            currency: "USD",
          }
        : input
    )
    assert.deepEqual(
      restriccionesRevision({ action: "correct", blocked: true }, result),
      []
    )
    assert.equal(result.error?.name, "EmailSetupStateError")
  }
})

test("Dado dos correcciones de la misma revisión, cuando llegan a la vez, entonces solo una se guarda y la otra exige volver a revisar", async () => {
  const f = preparar(),
    input = correccion(f)
  const results = await Promise.all([
    ejecutar(f, input),
    ejecutar(f, {
      ...input,
      action: "correct",
      accountId: "cuenta-chile",
      date: "2026-12-21",
      amount: 19828,
      currency: "CLP",
    }),
  ])
  assert.deepEqual(
    restriccionesRevision({ action: "correct", blocked: false }, results),
    []
  )
  assert.equal(results.filter((r) => !r.error).length, 1)
  assert.equal(
    results.find((r) => r.error)?.error?.name,
    "EmailSetupStateError"
  )
  assert.equal(f.pending.revision, 4)
})

test("Dado un aviso ya corregido, cuando Luna propone otros datos al reintentar, entonces conserva la cuenta y el monto que guardó la persona", async () => {
  const f = preparar()
  f.record({
    correctedAccountId: "cuenta-chile",
    amount: "19828",
    currency: "CLP",
    date: new Date("2026-12-20T00:00:00Z"),
  })
  const before = { ...f.pending }
  const result = await ejecutar(f, pedido(f, "retry"))
  assert.deepEqual(
    restriccionesRevision({ action: "retry", blocked: false }, result),
    []
  )
  assert.equal(detalles(result).correctedAccountId, "cuenta-chile")
  assert.deepEqual(f.pending, before)
  assert.equal(f.writes.length, 0)
})

test("Dado permisos retirados durante la descarga o la respuesta de Luna, cuando termina la relectura, entonces descarta el resultado y conserva todos los datos", async () => {
  for (const stage of ["descarga", "Luna"]) {
    const f = preparar()
    const revoke = () => f.configure({ transfersSince: null })
    if (stage === "descarga") f.onFetch(revoke)
    else f.onLuna(revoke)
    const result = await ejecutar(f, pedido(f, "retry"))
    assert.deepEqual(
      restriccionesRevision(
        { action: "retry", blocked: false, interrupted: true },
        result
      ),
      []
    )
    assert.equal(result.error?.name, "EmailSetupStateError")
    assert.equal(f.luna.length, stage === "descarga" ? 0 : 1)
    assert.equal(f.writes.length, 0)
  }
})

test("Cuando una tarjeta tiene cupo en dólares, la corrección usa esa moneda sin confundirla con la cuenta corriente ni con el cupo nacional", async () => {
  const f = preparar()
  f.record({
    senderBank: "Banco de Chile",
    reason: "conflict",
    issues: ["reader_amount"],
  })
  f.deps.store.listInstruments = async () => ({
    accounts: [
      {
        id: "tarjeta",
        accountType: "credit_card",
        currency: "CLP",
        externalRef: "4321",
        cardLast4: "4321",
      },
    ],
    buckets: (["CLP", "USD"] as const).map((currency) => ({
      id: currency,
      accountId: "tarjeta",
      kind: currency === "CLP" ? "credit_national" : "credit_international",
      currency,
      limitAmount: Money.of(1000, currency),
      used: Money.zero(currency),
      available: Money.of(1000, currency),
    })),
  })
  const opened = await ejecutar(f, pedido(f))
  assert.deepEqual(
    restriccionesRevision({ action: "inspect", blocked: false }, opened),
    []
  )
  assert.deepEqual(
    detalles(opened).accounts.map((a) => a.currency),
    ["CLP", "USD"]
  )
  const result = await ejecutar(f, {
    ...correccion(f),
    action: "correct",
    accountId: "tarjeta",
    currency: "USD",
    date: "2026-12-21",
    amount: 19.87,
  })
  assert.deepEqual(
    restriccionesRevision({ action: "correct", blocked: false }, result),
    []
  )
  assert.equal(f.pending.amount, "19.87")
  assert.equal(f.pending.currency, "USD")
})

test("Cuando se pausa la lectura al volver a consultar el pendiente, el reintento se detiene antes de usar créditos", async () => {
  const f = preparar()
  const store = f.deps.store.readings!
  const previous = store.getPending!
  let calls = 0
  store.getPending = async (...args) => {
    const row = await previous(...args)
    if (++calls === 2) f.pause()
    return row
  }
  const result = await ejecutar(f, pedido(f, "retry"))
  assert.deepEqual(
    restriccionesRevision(
      { action: "retry", blocked: false, interrupted: true },
      result
    ),
    []
  )
  assert.equal(f.luna.length, 0)
  assert.equal(f.writes.length, 0)
})

test("Al revisar un aviso antiguo se explica la frase del pie sin atribuir a Luna una diferencia que nunca se guardó", async () => {
  for (const reason of ["incomplete", "conflict"] as const) {
    const f = preparar()
    f.record({ reason })
    f.messages([
      {
        ...aviso,
        htmlBody: aviso.htmlBody.replace(
          " DATOS PRIVADOS DEL MENSAJE",
          ". Ingresa a tu cuenta desde la app."
        ),
      },
    ])
    const result = await ejecutar(f, pedido(f))
    assert.deepEqual(
      restriccionesRevision({ action: "inspect", blocked: false }, result),
      []
    )
    assert.deepEqual(detalles(result).issues, [
      reason === "incomplete" ? "bank_text" : "previous_conflict",
      "credit",
    ])
    assert.equal(detalles(result).suggestion?.accountId, "cuenta-chile")
    assert.equal(f.luna.length, 0)
  }
})

test("Dado un pendiente recuperable con advertencias guardadas, cuando se abre para revisar, entonces las reglas recuperan la sugerencia sin créditos y conservan la advertencia anterior", async () => {
  const casos = [
    {
      reason: "incomplete",
      issues: ["amount"],
      advertencia: "previous_incomplete",
    },
    { reason: "unavailable", issues: ["unavailable"] },
    { reason: "unmatched", issues: ["unmatched"] },
    {
      reason: "conflict",
      issues: ["reader_amount"],
      advertencia: "previous_conflict",
    },
  ] as const
  for (const caso of casos) {
    const f = preparar()
    f.record({ reason: caso.reason, issues: [...caso.issues] })
    const result = await ejecutar(f, pedido(f))
    assert.deepEqual(
      restriccionesRevision({ action: "inspect", blocked: false }, result),
      []
    )
    assert.equal(f.queries.length, 1, caso.reason)
    assert.equal(f.luna.length, 0, caso.reason)
    assert.deepEqual(
      detalles(result).suggestion,
      {
        accountId: "cuenta-chile",
        amount: 19827,
        date: "2026-12-21",
        currency: "CLP",
        kind: "credit",
      },
      caso.reason
    )
    if ("advertencia" in caso)
      assert.ok(detalles(result).issues.includes(caso.advertencia), caso.reason)
    assert.ok(detalles(result).issues.includes("credit"), caso.reason)
  }
})

test("Dado un pendiente por copias contradictorias, duplicado o ya corregido, cuando se abre para revisar, entonces conserva su advertencia sin releer ni sugerir otro movimiento", async () => {
  for (const problema of ["copies", "duplicate", "corrected"] as const) {
    const f = preparar()
    f.record({
      reason: "conflict",
      issues: [problema],
      correctedAccountId: problema === "corrected" ? "cuenta-chile" : null,
    })
    const result = await ejecutar(f, pedido(f))
    assert.deepEqual(
      restriccionesRevision({ action: "inspect", blocked: false }, result),
      []
    )
    assert.equal(f.queries.length, 0, problema)
    assert.equal(detalles(result).suggestion, null, problema)
    assert.ok(detalles(result).issues.includes(problema), problema)
  }
})

test("Dado consentimiento de fragmento posterior a un aviso, cuando se reintenta explícitamente con Luna, entonces incluye el fragmento solo si ese permiso sigue activo", async () => {
  for (const consentimiento of [null, new Date(+fecha + 1)]) {
    const f = preparar()
    f.configure({ lunaContextSince: consentimiento })
    const result = await ejecutar(f, pedido(f, "retry"))
    assert.deepEqual(
      restriccionesRevision({ action: "retry", blocked: false }, result),
      []
    )
    assert.equal(f.luna.length, 1)
    if (consentimiento) assert.ok(f.luna[0].fragment?.trim())
    else assert.equal(f.luna[0].fragment, undefined)
  }
})

test("Dado una revisión preparada con fragmento autorizado, cuando se revoca ese permiso antes de reintentar, entonces exige renovar la revisión antes de descargar o gastar créditos", async () => {
  const f = preparar()
  f.configure({ lunaContextSince: inicio })
  const input = pedido(f, "retry")
  f.configure({ lunaContextSince: null })
  const result = await ejecutar(f, input)
  assert.deepEqual(
    restriccionesRevision({ action: "retry", blocked: true }, result),
    []
  )
  assert.equal(result.error?.name, "EmailSetupStateError")
})

test("Dado Luna leyendo un fragmento autorizado, cuando se revoca ese permiso antes de recibir su respuesta, entonces descarta la sugerencia sin guardar ni mover dinero", async () => {
  const f = preparar()
  f.configure({ lunaContextSince: inicio })
  f.onLuna(() => f.configure({ lunaContextSince: null }))
  const result = await ejecutar(f, pedido(f, "retry"))
  assert.deepEqual(
    restriccionesRevision(
      { action: "retry", blocked: false, interrupted: true },
      result
    ),
    []
  )
  assert.equal(result.error?.name, "EmailSetupStateError")
  assert.equal(result.result, undefined)
})

test("Dado una revisión que cambia mientras se prepara la llamada de Luna, cuando el proveedor verifica la vigencia antes de pagar, entonces rechaza la revisión sin iniciar la llamada de pago", async () => {
  const f = preparar()
  let configuraciones = 0
  f.deps.luna!.read = async (input, guard) => {
    configuraciones++
    await Promise.resolve()
    f.record({ revision: f.pending.revision + 1 })
    await guard?.()
    f.luna.push(input)
    return propuesta(input)
  }
  const result = await ejecutar(f, pedido(f, "retry"))
  assert.deepEqual(
    restriccionesRevision(
      { action: "retry", blocked: false, interrupted: true },
      result
    ),
    []
  )
  assert.equal(configuraciones, 1)
  assert.equal(f.luna.length, 0)
  assert.equal(result.error?.name, "EmailSetupStateError")
  assert.equal(result.result, undefined)
})

test("Dado una diferencia anterior de monto entre lectores, cuando se vuelve a revisar con o sin sugerencia, entonces conserva esa causa en los motivos anteriores y muestra aparte el estado actual", async () => {
  for (const encontrado of [true, false]) {
    const f = preparar()
    f.record({ reason: "conflict", issues: ["reader_amount"] })
    if (!encontrado) f.messages([])
    const result = await ejecutar(f, pedido(f))
    assert.deepEqual(
      restriccionesRevision({ action: "inspect", blocked: false }, result),
      []
    )
    const detalle = detalles(result)
    assert.deepEqual(detalle.previousIssues, ["reader_amount"])
    assert.equal(detalle.issues.includes("reader_amount"), false)
    assert.equal(detalle.suggestion !== null, encontrado)
    assert.ok(detalle.issues.includes(encontrado ? "credit" : "not_found"))
    assert.equal(f.luna.length, 0)
  }
})
