import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { Money } from "../../../domain/finance/money.ts"
import type { Prisma } from "./generated/client.ts"
import { makeEmailSetupStore } from "./email-connection.infrastructure.ts"

const fecha = new Date("2026-12-10T12:00:00Z")
const aviso = (
  externalId: string,
  cuenta = "tarjeta",
  direction: "credit" | "debit" = "debit"
) => ({
  externalId,
  accountId: cuenta,
  bucketId: cuenta,
  bucketKind:
    cuenta === "tarjeta" ? ("credit_national" as const) : ("cash" as const),
  date: fecha,
  bankReceivedAt: fecha,
  description: "COMPRA COMERCIO",
  amount: Money.of(12000, "CLP"),
  direction,
  isInternal: direction === "credit",
  internalKind: direction === "credit" ? ("card_payment" as const) : null,
})
type Fila = {
  id: string
  accountId: string
  externalId: string | null
  reconciliation: object | null
  transactionDate: Date
  description: string
  amount: string
  currency: string
  direction: string
  isInternal: boolean
}
const fila = (
  id: string,
  externalId: string | null,
  accountId = "tarjeta"
): Fila => ({
  id,
  accountId,
  externalId,
  reconciliation: externalId ? null : {},
  transactionDate: fecha,
  description: "COMPRA COMERCIO",
  amount: "12000",
  currency: "CLP",
  direction: "debit",
  isInternal: false,
})

type ResultadoAvisos =
  | { createdExternalIds: string[]; ambiguousExternalIds: string[] }
  | { created: string[]; pending: number }
function restriccionesIntegridad(
  salida: ResultadoAvisos | ResultadoAvisos[],
  esperado: { creados: number; pendientes: number }
) {
  let creados = 0
  let pendientes = 0
  for (const registro of Array.isArray(salida) ? salida : [salida]) {
    if ("createdExternalIds" in registro) {
      creados += registro.createdExternalIds.length
      pendientes += registro.ambiguousExternalIds.length
    } else {
      creados += registro.created.length
      pendientes += registro.pending
    }
  }
  const errores: string[] = []
  if (creados !== esperado.creados)
    errores.push("Cambió la cantidad de movimientos sin respaldo")
  if (pendientes !== esperado.pendientes)
    errores.push("Se perdió un aviso que necesita revisión")
  return errores
}

test("Modelo · recuperar avisos conserva cada movimiento y los conflictos por revisar", () => {
  if (
    !isDeepStrictEqual(
      restriccionesIntegridad(
        { created: [], pending: 2 },
        { creados: 0, pendientes: 2 }
      ),
      []
    )
  )
    throw new Error("Revisión válida")
  if (
    !isDeepStrictEqual(
      restriccionesIntegridad(
        { created: ["cargo", "pago"], pending: 0 },
        { creados: 0, pendientes: 2 }
      ),
      [
        "Cambió la cantidad de movimientos sin respaldo",
        "Se perdió un aviso que necesita revisión",
      ]
    )
  )
    throw new Error("Duplicación no detectada")
})

function almacen(
  initial: Fila[] = [],
  pagoPosterior: boolean | { date: Date; receivedAt: Date | null } = false,
  carrera = false
) {
  const filas = initial.map((f) => ({ ...f }))
  let consultasPagos = 0
  let consultasCartola = 0
  let liberar: (() => void) | undefined
  const ambos = new Promise<void>((resolve) => {
    liberar = resolve
  })
  const db = {
    transaction: {
      findUnique: async ({ where }: Prisma.TransactionFindUniqueArgs) => {
        const key = where.accountId_externalId!
        return (
          filas.find(
            (f) =>
              f.accountId === key.accountId && f.externalId === key.externalId
          ) ?? null
        )
      },
      findFirst: async () => (pagoPosterior ? { id: "pago-posterior" } : null),
      findMany: async ({ where }: Prisma.TransactionFindManyArgs) => {
        if (
          where?.externalId &&
          typeof where.externalId === "object" &&
          "in" in where.externalId
        ) {
          const ids = where.externalId.in as string[]
          return filas.filter((f) => f.externalId && ids.includes(f.externalId))
        }
        if (where?.internalKind || where?.isInternal) {
          consultasPagos++
          assert.equal(where.userId, "usuario")
          assert.equal(where.direction, "credit")
          assert.deepEqual(where.accountId, { in: ["tarjeta"] })
          return pagoPosterior
            ? [
                {
                  id: "pago-posterior",
                  accountId: "tarjeta",
                  bucketId: "tarjeta",
                  currency: "CLP",
                  transactionDate:
                    typeof pagoPosterior === "object"
                      ? pagoPosterior.date
                      : new Date("2026-12-11"),
                  bankReceivedAt:
                    typeof pagoPosterior === "object"
                      ? pagoPosterior.receivedAt
                      : new Date("2026-12-11T12:00:00Z"),
                },
              ]
            : []
        }
        const candidatas = filas
          .filter(
            (f) => f.externalId === null || (where?.OR && f.reconciliation)
          )
          .map((f) => ({ ...f }))
        if (carrera) {
          consultasCartola++
          if (consultasCartola === 2) liberar!()
          await ambos
        }
        return candidatas
      },
      update: async ({ where, data }: Prisma.TransactionUpdateArgs) => {
        const actual = filas.find((f) => f.id === where.id)!
        Object.assign(actual, data)
        return actual
      },
      updateMany: async ({ where, data }: Prisma.TransactionUpdateManyArgs) => {
        const actual = filas.find(
          (f) =>
            f.id === where?.id &&
            (where?.externalId !== null || f.externalId === null)
        )
        if (!actual) return { count: 0 }
        Object.assign(actual, data)
        return { count: 1 }
      },
      upsert: async ({
        where,
        create,
        update,
      }: Prisma.TransactionUpsertArgs) => {
        const key = where.accountId_externalId!
        const actual = filas.find(
          (f) =>
            f.accountId === key.accountId && f.externalId === key.externalId
        )
        if (actual) Object.assign(actual, update)
        else
          filas.push({
            ...fila(`nueva-${filas.length}`, key.externalId, key.accountId),
            ...create,
          } as Fila)
      },
    },
  }
  return {
    store: makeEmailSetupStore(db as unknown as Prisma.TransactionClient),
    filas,
    consultasPagos: () => consultasPagos,
  }
}

test("Un pago registrado sin sufijo no se duplica como tarjeta y cuenta al recuperarlo", async () => {
  const { store, filas } = almacen([fila("pago", "email:mid:pago")])
  const result = await store.upsertMovements(
    "usuario",
    [
      aviso("email:mid:pago:card", "tarjeta", "credit"),
      aviso("email:mid:pago:cash", "cuenta"),
    ],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 0,
      pendientes: 2,
    }),
    []
  )
  assert.equal(filas.length, 1)
})

test("Un pago con ambas patas no se duplica cuando las reglas vuelven a leer la identidad base", async () => {
  const { store, filas } = almacen([
    fila("tarjeta", "email:mid:pago:card"),
    fila("cuenta", "email:mid:pago:cash", "cuenta"),
  ])
  const result = await store.upsertMovements(
    "usuario",
    [aviso("email:mid:pago", "tarjeta", "credit")],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 0,
      pendientes: 1,
    }),
    []
  )
  assert.equal(filas.length, 2)
})

test("Las patas de tarjeta y cuenta del mismo aviso siguen siendo dos movimientos", async () => {
  const { store, filas } = almacen()
  const result = await store.upsertMovements(
    "usuario",
    [
      aviso("email:mid:pago:card", "tarjeta", "credit"),
      aviso("email:mid:pago:cash", "cuenta"),
    ],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, { creados: 2, pendientes: 0 }),
    []
  )
  assert.equal(filas.length, 2)
})

test("Una compra recuperada anterior a un pago de tarjeta queda en revisión y no crea deuda falsa", async () => {
  const { store, filas } = almacen([], true)
  const result = await store.upsertMovements(
    "usuario",
    [aviso("email:mid:compra")],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 0,
      pendientes: 1,
    }),
    []
  )
  assert.equal(filas.length, 0)
})

test("Dos avisos iguales concurrentes conservan el primero vinculado a cartola y dejan el otro en revisión", async () => {
  const { store, filas } = almacen([fila("cartola", null)], false, true)
  const results = await Promise.all([
    store.upsertMovements("usuario", [aviso("email:mid:primero")], true),
    store.upsertMovements("usuario", [aviso("email:mid:segundo")], true),
  ])
  assert.deepEqual(
    restriccionesIntegridad(results, { creados: 0, pendientes: 1 }),
    []
  )
  const pendiente = results.flatMap((r) => r.ambiguousExternalIds)[0]
  assert.notEqual(filas[0].externalId, pendiente)
  assert.equal(filas.length, 1)
})

test("Releer las dos patas con la misma identidad conserva ambas filas sin volver a crearlas", async () => {
  const { store, filas } = almacen([
    fila("tarjeta", "email:mid:pago:card"),
    fila("cuenta", "email:mid:pago:cash", "cuenta"),
  ])
  const result = await store.upsertMovements(
    "usuario",
    [
      aviso("email:mid:pago:card", "tarjeta", "credit"),
      aviso("email:mid:pago:cash", "cuenta"),
    ],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 0,
      pendientes: 0,
    }),
    []
  )
  assert.equal(filas.length, 2)
})

test("La identidad base y sus patas en el mismo lote se revisan antes de guardar cualquiera", async () => {
  const { store, filas } = almacen()
  const result = await store.upsertMovements(
    "usuario",
    [
      aviso("email:mid:pago", "tarjeta", "credit"),
      aviso("email:mid:pago:card", "tarjeta", "credit"),
      aviso("email:mid:pago:cash", "cuenta"),
    ],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 0,
      pendientes: 3,
    }),
    []
  )
  assert.equal(filas.length, 0)
})

test("Un pago posterior en otra tarjeta no impide recuperar una compra independiente", async () => {
  const { store, filas } = almacen()
  const result = await store.upsertMovements(
    "usuario",
    [aviso("email:mid:compra")],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 1,
      pendientes: 0,
    }),
    []
  )
  assert.equal(filas.length, 1)
})

test("Un pago de tarjeta no bloquea una compra de débito de la cuenta corriente", async () => {
  const { store, filas } = almacen([], true)
  const result = await store.upsertMovements(
    "usuario",
    [aviso("email:mid:debito", "cuenta")],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 1,
      pendientes: 0,
    }),
    []
  )
  assert.equal(filas.length, 1)
})

test("Un aviso ya vinculado a otra cuenta queda para revisar sin copiarlo a una tarjeta distinta", async () => {
  const { store, filas } = almacen([
    fila("otra", "email:mid:pago:card", "otra-tarjeta"),
  ])
  const result = await store.upsertMovements(
    "usuario",
    [
      aviso("email:mid:pago:card", "tarjeta", "credit"),
      aviso("email:mid:pago:cash", "cuenta"),
    ],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 0,
      pendientes: 2,
    }),
    []
  )
  assert.equal(filas.length, 1)
})

async function importarAvisos(
  pagoPosterior: boolean | { date: Date; receivedAt: Date | null },
  eventos: import("../../../domain/finance/mailbox-reading.ts").EmailEvent[]
) {
  const { importMailboxMessages } =
    await import("../../../application/finance-use-cases/email-connection-use-cases.ts")
  const { store } = almacen([], pagoPosterior)
  const mailbox = {
    id: "correo",
    userId: "usuario",
    emailProvider: "outlook",
    emailAddress: "demo@example.test",
    status: "active",
    createdAt: new Date("2026-12-01"),
    deltaLink: null,
    subscriptionId: null,
    subscriptionExpiresAt: null,
    lastSyncedAt: null,
    lastError: null,
    discardedCount: 0,
  } as const
  const link = {
    id: "conexion",
    mailboxId: mailbox.id,
    userId: "usuario",
    bankProvider: "bancoprueba",
    bankId: "banco",
    label: null,
    status: "active",
    createdAt: mailbox.createdAt,
    skippedCount: 0,
    lastBalanceReconciledAt: mailbox.createdAt,
  } as const
  const registros: import("../../../domain/finance/mailbox-reading.ts").StoredReading[] =
    []
  const saldos: number[] = []
  const bucket = {
    id: "tarjeta",
    accountId: "tarjeta",
    kind: "credit_national" as const,
    currency: "CLP" as const,
    limitAmount: Money.of(100000, "CLP"),
    used: Money.zero("CLP"),
    available: Money.of(100000, "CLP"),
  }
  const deps = {
    registry: [
      {
        key: "bancoprueba",
        name: "Banco Prueba",
        senders: ["avisos@bancoprueba.cl"],
        parse: (message: { id: string }) => ({
          ok: true,
          event: eventos.find((e) => e.externalId === message.id)!,
        }),
      },
    ],
    mailboxes: { findById: async () => mailbox },
    links: { listByMailbox: async () => [link], update: async () => link },
    store: {
      ...store,
      listActiveLinks: async () => [link],
      listInstruments: async () => ({
        accounts: [
          {
            id: "tarjeta",
            accountType: "credit_card",
            currency: "CLP",
            externalRef: "1234",
            cardLast4: "1234",
          },
        ],
        buckets: [bucket],
      }),
      readings: {
        known: async () => new Set(),
        save: async (
          _user: string,
          _mailbox: string,
          rows: typeof registros
        ) => {
          registros.push(...rows)
          return rows.filter((r) => r.reason !== "processed").length
        },
      },
      updateBucketAmounts: async (_id: string, amounts: { used: Money }) => {
        saldos.push(amounts.used.toMajor())
      },
      setAccountBalance: async () => {},
      markBankSynced: async () => {},
    },
  } as unknown as import("../../../application/finance-use-cases/email-connection-use-cases.ts").EmailConnectionDeps
  const result = await importMailboxMessages(
    deps,
    mailbox,
    [link],
    eventos.map((event) => ({
      id: event.externalId,
      internetMessageId: `<${event.externalId}@example.test>`,
      from: "avisos@bancoprueba.cl",
      subject: "Compra de tarjeta",
      receivedAt: event.receivedAt,
      htmlBody: `Compra ${event.externalId} por $12.000`,
    })),
    new Date("2026-12-15"),
    "live"
  )
  return { ...result, registros, saldos }
}

const compraTarjeta =
  (): import("../../../domain/finance/mailbox-reading.ts").EmailEvent => ({
    kind: "expense",
    source: "compra_tarjeta",
    externalId: "email:mid:compra",
    description: "COMPRA COMERCIO",
    amount: Money.of(12000, "CLP"),
    date: fecha,
    receivedAt: new Date("2026-12-12T12:00:00Z"),
    instrument: { kind: "credit_card", last4: "1234" },
    paymentTarget: null,
    cashLeg: null,
    tefId: null,
  })

test("Recuperar una compra anterior a un pago conserva el saldo y guarda su aviso para revisión", async () => {
  const result = await importarAvisos(true, [compraTarjeta()])
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 0,
      pendientes: 1,
    }),
    []
  )
  assert.deepEqual(
    result.registros.map((r) => r.reason),
    ["conflict"]
  )
  assert.deepEqual(result.saldos, [])
})

test("Un lote que recibe primero el pago y después una compra anterior proyecta la tarjeta en orden de compra y pago", async () => {
  const compra = compraTarjeta()
  const pago = {
    ...compra,
    kind: "internal_payment" as const,
    source: "pago_tarjeta" as const,
    externalId: "email:mid:pago",
    date: new Date("2026-12-11T12:00:00Z"),
    receivedAt: new Date("2026-12-11T12:00:00Z"),
    paymentTarget: "credit_national" as const,
  }
  const result = await importarAvisos(false, [pago, compra])
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 2,
      pendientes: 0,
    }),
    []
  )
  assert.deepEqual(result.saldos, [0])
})

test("Una compra ya conciliada no impide otra de distinto monto en el mismo comercio", async () => {
  const { store, filas } = almacen([
    {
      ...fila("cartola", "email:mid:primero"),
      reconciliation: { confirmado: true },
    },
  ])
  const result = await store.upsertMovements("usuario", [
    {
      ...aviso("email:mid:otro"),
      amount: Money.of(15600, "CLP"),
    },
  ])
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 1,
      pendientes: 0,
    }),
    []
  )
  assert.equal(filas.length, 2)
})

test("Dos avisos iguales en el mismo lote no reclaman dos veces una compra conciliada", async () => {
  const { store, filas } = almacen([fila("cartola", null)])
  const result = await store.upsertMovements(
    "usuario",
    [aviso("email:mid:uno"), aviso("email:mid:dos")],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 0,
      pendientes: 1,
    }),
    []
  )
  assert.equal(filas.length, 1)
})

test("Un pago de la mañana permite recuperar una compra de la tarde del mismo día", async () => {
  const { store } = almacen([], {
    date: new Date("2026-12-10"),
    receivedAt: new Date("2026-12-10T10:00:00Z"),
  })
  const result = await store.upsertMovements(
    "usuario",
    [
      {
        ...aviso("email:mid:tarde"),
        bankReceivedAt: new Date("2026-12-10T16:00:00Z"),
      },
    ],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 1,
      pendientes: 0,
    }),
    []
  )
})

test("Compra y pago anteriores al saldo confirmado se recuperan sin mover el saldo", async () => {
  const compra = {
    ...compraTarjeta(),
    date: new Date("2026-11-10"),
    receivedAt: new Date("2026-11-10T12:00:00Z"),
  }
  const result = await importarAvisos(
    {
      date: new Date("2026-11-20"),
      receivedAt: new Date("2026-11-20T10:00:00Z"),
    },
    [compra]
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 1,
      pendientes: 0,
    }),
    []
  )
  assert.deepEqual(
    result.registros.map((r) => r.reason),
    ["processed"]
  )
  assert.deepEqual(result.saldos, [])
})

for (const [nombre, receivedAt] of [
  [
    "Un pago de la tarde deja en revisión una compra de la mañana",
    new Date("2026-12-10T18:00:00Z"),
  ],
  ["Un pago sin hora deja en revisión una compra del mismo día", null],
] as const) {
  test(nombre, async () => {
    const { store } = almacen([], { date: new Date("2026-12-10"), receivedAt })
    const result = await store.upsertMovements(
      "usuario",
      [
        {
          ...aviso("email:mid:compra"),
          bankReceivedAt: new Date("2026-12-10T16:00:00Z"),
        },
      ],
      true
    )
    assert.deepEqual(
      restriccionesIntegridad(result, { creados: 0, pendientes: 1 }),
      []
    )
  })
}

test("Las compras de un lote consultan una sola vez los pagos que pueden comprometer el saldo", async () => {
  const { store, consultasPagos } = almacen()
  const result = await store.upsertMovements(
    "usuario",
    [aviso("email:mid:uno"), aviso("email:mid:dos")],
    true
  )
  assert.deepEqual(
    restriccionesIntegridad(result, {
      creados: 2,
      pendientes: 0,
    }),
    []
  )
  assert.equal(consultasPagos(), 1)
})
