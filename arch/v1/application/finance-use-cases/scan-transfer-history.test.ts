import assert from "node:assert/strict"
import { test } from "node:test"
import { Money } from "../../domain/finance/money.ts"
import type {
  BankEmailMessage,
  BankMailProvider,
} from "../../domain/finance/email-connection.domain.ts"
import type { EmailEvent } from "./bank-email-map.ts"
import {
  scanTransferHistory,
  type TransferHistoryDeps,
  type TransferHistoryScope,
  type TransferHistoryMovement,
} from "./scan-transfer-history.ts"

const date = (s = "2026-12-10T12:00:00Z") => new Date(s)
const destination = { bankKey: "bice", accountNumber: "98765432", rut: null }
function setup() {
  const scope: TransferHistoryScope = {
    userId: "u",
    bankId: "bank",
    bankProvider: "fake",
    mailboxId: "mail",
    linkId: "link",
    mailboxUserId: "u",
    mailboxStatus: "active",
    linkStatus: "active",
    lastBalanceReconciledAt: null,
    accounts: [
      {
        id: "account",
        accountType: "checking",
        currency: "CLP",
        externalRef: "12345678",
        cardLast4: null,
        reconciledUntil: null,
      },
    ],
  }
  const movement: TransferHistoryMovement = {
    id: "movement",
    accountId: "account",
    externalId: "email:txn:synthetic",
    origin: "email",
    direction: "debit",
    currency: "CLP",
    amount: Money.of(12500, "CLP"),
    date: date("2026-12-10T00:00:00Z"),
    bankReceivedAt: date(),
    reconciliation: null,
    destinationBank: null,
    destinationHash: null,
    destinationLast4: null,
    destinationRutHash: null,
    status: "confirmed",
    isInternal: false,
    bucketReconciledAt: null,
    bucketId: null,
  }
  const event: EmailEvent = {
    kind: "expense",
    source: "transferencia",
    amount: movement.amount,
    date: movement.date,
    receivedAt: date(),
    description: "Transferencia",
    instrument: { kind: "checking", ref: "12345678" },
    paymentTarget: null,
    cashLeg: null,
    tefId: null,
    externalId: movement.externalId!,
    destination,
  }
  let messages: BankEmailMessage[] = [
    {
      id: "msg",
      internetMessageId: null,
      from: "bank@example.test",
      subject: "",
      htmlBody: "",
      receivedAt: date(),
    },
  ]
  const reads: unknown[][] = []
  const writes: unknown[][] = []
  const mail = {
    listMessagesSince: async (...args: unknown[]) => {
      reads.push(args)
      return messages
    },
  } as unknown as BankMailProvider
  const deps: TransferHistoryDeps = {
    mail,
    registry: [
      {
        key: "fake",
        name: "Sintético",
        senders: ["bank@example.test"],
        parse: () => ({ ok: true, event }),
      },
    ],
    store: {
      listScopes: async () => [scope],
      listMovements: async () => [movement],
      saveDestination: async (...args) => {
        writes.push(args)
      },
    },
  }
  return {
    deps,
    scope,
    movement,
    event,
    reads,
    writes,
    setMessages: (m: BankEmailMessage[]) => {
      messages = m
    },
  }
}

test("Relee un mes por el proveedor y guarda únicamente el destino del cargo existente", async () => {
  const f = setup()
  await scanTransferHistory(f.deps, "u")
  assert.equal(f.reads.length, 1)
  assert.deepEqual(f.reads[0], [
    "mail",
    date("2026-12-01T00:00:00Z"),
    date("2026-12-31T23:59:59.999Z"),
    ["bank@example.test"],
  ])
  assert.equal(f.writes.length, 1)
  assert.deepEqual(f.writes[0], ["u", f.scope, f.movement, destination])
})

for (const [label, change] of Object.entries({
  "otro dueño": (f: ReturnType<typeof setup>) => {
    f.scope.userId = "other"
  },
  "buzón ajeno": (f: ReturnType<typeof setup>) => {
    f.scope.mailboxUserId = "other"
  },
  "buzón inactivo": (f: ReturnType<typeof setup>) => {
    f.scope.mailboxStatus = "reauth_required"
  },
  "vínculo inactivo": (f: ReturnType<typeof setup>) => {
    f.scope.linkStatus = "pending_setup"
  },
  conciliado: (f: ReturnType<typeof setup>) => {
    f.movement.reconciliation = {}
  },
  "corte de cuenta": (f: ReturnType<typeof setup>) => {
    f.scope.accounts[0].reconciledUntil = date("2026-12-11T00:00:00Z")
  },
  "corte de bucket": (f: ReturnType<typeof setup>) => {
    f.movement.bucketReconciledAt = date("2026-12-11T00:00:00Z")
  },
  "destino existente": (f: ReturnType<typeof setup>) => {
    f.movement.destinationHash = "hash"
  },
  "metadata parcial": (f: ReturnType<typeof setup>) => {
    f.movement.destinationLast4 = "5432"
  },
  abono: (f: ReturnType<typeof setup>) => {
    f.movement.direction = "credit"
  },
  USD: (f: ReturnType<typeof setup>) => {
    f.movement.currency = "USD"
  },
  cartola: (f: ReturnType<typeof setup>) => {
    f.movement.origin = "statement"
  },
  "sin identidad": (f: ReturnType<typeof setup>) => {
    f.movement.externalId = null
  },
  "cuenta ajena": (f: ReturnType<typeof setup>) => {
    f.movement.accountId = "other"
  },
})) {
  test(`Omite sin leer correo un movimiento ${label}`, async () => {
    const f = setup()
    change(f)
    await scanTransferHistory(f.deps, "u")
    assert.equal(f.reads.length, 0)
    assert.equal(f.writes.length, 0)
  })
}

for (const [label, change] of Object.entries({
  "importe distinto": (f: ReturnType<typeof setup>) => {
    f.event.amount = Money.of(1, "CLP")
  },
  "identidad distinta": (f: ReturnType<typeof setup>) => {
    f.event.externalId = "other"
  },
  "cuenta distinta": (f: ReturnType<typeof setup>) => {
    f.event.instrument = { kind: "checking", ref: "11112222" }
  },
  "origen ambiguo": (f: ReturnType<typeof setup>) => {
    f.scope.accounts.push({ ...f.scope.accounts[0], id: "another" })
  },
  "sin destino": (f: ReturnType<typeof setup>) => {
    delete f.event.destination
  },
  "pago interno": (f: ReturnType<typeof setup>) => {
    f.event.kind = "internal_payment"
  },
  compra: (f: ReturnType<typeof setup>) => {
    f.event.source = "cargo_cuenta"
  },
  "remitente ajeno": (f: ReturnType<typeof setup>) => {
    f.setMessages([
      {
        id: "bad",
        internetMessageId: null,
        from: "stranger@example.test",
        subject: "",
        htmlBody: "",
        receivedAt: date(),
      },
    ])
  },
})) {
  test(`No inventa destino con ${label}`, async () => {
    const f = setup()
    change(f)
    await scanTransferHistory(f.deps, "u")
    assert.equal(f.writes.length, 0)
  })
}

test("No elige el primer destino cuando dos avisos con igual identidad se contradicen", async () => {
  const f = setup()
  f.setMessages(
    ["a", "b"].map((id) => ({
      id,
      internetMessageId: null,
      from: "bank@example.test",
      subject: "",
      htmlBody: "",
      receivedAt: date(),
    }))
  )
  f.deps.registry = [
    {
      ...f.deps.registry![0],
      parse: (msg) => ({
        ok: true,
        event: {
          ...f.event,
          destination: {
            ...destination,
            accountNumber: msg.id === "a" ? "98765432" : "11112222",
          },
        },
      }),
    },
  ]
  await scanTransferHistory(f.deps, "u")
  assert.equal(f.writes.length, 0)
})

test("Recupera destinos anteriores al snapshot inicial del vínculo", async () => {
  const f = setup()
  f.scope.lastBalanceReconciledAt = date("2026-12-14T12:00:00Z")
  await scanTransferHistory(f.deps, "u")
  assert.equal(f.writes.length, 1)
})

test("El corte de cuenta incluye todo su día civil en Chile", async () => {
  const f = setup()
  f.scope.accounts[0].reconciledUntil = date("2026-12-11T01:00:00Z") // 10-dic en Chile
  await scanTransferHistory(f.deps, "u")
  assert.equal(f.reads.length, 0)
  assert.equal(f.writes.length, 0)
})

test("Sin fecha de recepción recupera el correo del último día chileno aunque llegue el mes siguiente en UTC", async () => {
  const f = setup()
  f.movement.bankReceivedAt = null
  f.movement.date = date("2026-12-31T00:00:00Z")
  f.event.date = f.movement.date
  f.event.receivedAt = date("2027-01-01T01:00:00Z")
  f.setMessages([
    {
      id: "late",
      internetMessageId: null,
      from: "bank@example.test",
      subject: "",
      htmlBody: "",
      receivedAt: f.event.receivedAt,
    },
  ])
  await scanTransferHistory(f.deps, "u")
  assert.equal(f.writes.length, 1)
  assert.equal(
    (f.reads[0][2] as Date).toISOString(),
    "2027-01-01T23:59:59.999Z"
  )
})

test("Lee una sola vez cada mes con cargos y no recorre los meses vacíos intermedios", async () => {
  const f = setup()
  f.deps.store.listMovements = async () => [
    f.movement,
    { ...f.movement, id: "second", externalId: "another" },
    {
      ...f.movement,
      id: "old",
      externalId: "old",
      bankReceivedAt: date("2026-08-10T12:00:00Z"),
    },
  ]
  await scanTransferHistory(f.deps, "u")
  assert.equal(f.reads.length, 2)
  assert.deepEqual(
    f.reads.map((args) => (args[1] as Date).toISOString()),
    ["2026-12-01T00:00:00.000Z", "2026-08-01T00:00:00.000Z"]
  )
  assert.equal(f.writes.length, 1)
})

test("Un fallo de paginación del proveedor no escribe resultados parciales del mes", async () => {
  const f = setup()
  f.deps.mail.listMessagesSince = async () => {
    throw new Error("Límite de páginas")
  }
  await assert.rejects(scanTransferHistory(f.deps, "u"))
  assert.equal(f.writes.length, 0)
})

test("Un error del proveedor no expone cuerpos, identificadores ni credenciales", async () => {
  const f = setup()
  f.deps.mail.listMessagesSince = async () => {
    throw new Error("secret body account@example.test token")
  }
  await assert.rejects(scanTransferHistory(f.deps, "u"), (error) => {
    assert.ok(error instanceof Error)
    assert.doesNotMatch(
      error.message + error.stack,
      /secret body|account@example|token/
    )
    assert.equal(error.cause, undefined)
    return true
  })
  assert.equal(f.writes.length, 0)
})
