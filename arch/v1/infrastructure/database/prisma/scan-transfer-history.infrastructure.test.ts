import assert from "node:assert/strict"
import { test } from "node:test"
import { Money } from "../../../domain/finance/money.ts"
import { Prisma } from "./generated/client.ts"
import type {
  TransferHistoryMovement,
  TransferHistoryScope,
} from "../../../application/finance-use-cases/scan-transfer-history.ts"

// Sin DB: el singleton toma este cliente antes de importar los adaptadores.
const prisma = {
  userSetting: { findUnique: async () => null },
  ownTransferTarget: { findMany: async () => [] },
  financialAccount: { findMany: async () => [] },
  transaction: { findMany: async () => [] },
}
;(globalThis as unknown as { prisma: unknown }).prisma = prisma
const { makeTransferHistoryStore } =
  await import("./scan-transfer-history.infrastructure.ts")
const { ownTransferDeps } = await import("./own-transfer.infrastructure.ts")

const scope: TransferHistoryScope = {
  userId: "u",
  bankId: "bank",
  bankProvider: "bice",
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
  id: "m",
  accountId: "account",
  externalId: "email:txn:synthetic",
  origin: "email",
  direction: "debit",
  currency: "CLP",
  amount: Money.of(12500, "CLP"),
  date: new Date("2026-12-10"),
  bankReceivedAt: null,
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

test("La escritura solo incluye las cuatro columnas privadas y revalida dueño, cuenta, banco, buzón y cortes", async () => {
  let query: Prisma.TransactionUpdateManyArgs | undefined
  const db = {
    transaction: {
      updateMany: async (args: Prisma.TransactionUpdateManyArgs) => {
        query = args
        return { count: 1 }
      },
    },
  }
  const fields = {
    destinationBank: "bice",
    destinationHash: "hashed",
    destinationLast4: "5432",
    destinationRutHash: null,
  }
  const store = makeTransferHistoryStore(
    db as unknown as Prisma.TransactionClient,
    () => fields
  )
  await store.saveDestination("u", scope, movement, {
    bankKey: "bice",
    accountNumber: "98765432",
    rut: null,
  })
  assert.deepEqual(query!.data, fields)
  assert.equal(query!.where!.userId, "u")
  assert.equal(query!.where!.accountId, "account")
  assert.equal(query!.where!.externalId, movement.externalId)
  assert.equal(query!.where!.origin, "email")
  assert.equal(query!.where!.destinationHash, null)
  const account = query!.where!.account as Prisma.FinancialAccountWhereInput
  assert.equal(account.userId, "u")
  assert.equal(account.reconciledUntil, null)
  const bank = account.bank as Prisma.BankWhereInput
  assert.equal(bank.userId, "u")
  assert.equal(bank.id, "bank")
  assert.equal(bank.provider, "bice")
  const link = bank.emailBankLink as Prisma.EmailBankLinkWhereInput
  assert.equal(link.id, "link")
  assert.equal(link.status, "active")
  assert.deepEqual(link.mailbox, { id: "mail", userId: "u", status: "active" })
  assert.doesNotMatch(
    JSON.stringify(query),
    /98765432|accountNumber|description|balance|deltaLink/
  )
})

test("Pagina las lecturas de movimientos existentes sin crear o importar movimientos", async () => {
  const queries: Prisma.TransactionFindManyArgs[] = []
  const row = {
    ...movement,
    amount: "12500",
    transactionDate: movement.date,
    bucket: null,
  }
  const db = {
    transaction: {
      findMany: async (args: Prisma.TransactionFindManyArgs) => {
        queries.push(args)
        return queries.length === 1
          ? Array.from({ length: 200 }, (_, i) => ({ ...row, id: `m-${i}` }))
          : []
      },
    },
  }
  const store = makeTransferHistoryStore(
    db as unknown as Prisma.TransactionClient,
    () => {
      throw new Error("No escribe")
    }
  )
  const rows = await store.listMovements("u", {
    ...scope,
    accounts: [
      ...scope.accounts,
      { ...scope.accounts[0], id: "credit", accountType: "credit_card" },
      { ...scope.accounts[0], id: "usd", currency: "USD" },
    ],
  })
  assert.equal(rows.length, 200)
  assert.equal(queries.length, 2)
  assert.equal(queries[0].take, 200)
  assert.deepEqual(queries[0].where!.accountId, { in: ["account"] })
  assert.equal(queries[0].where!.origin, "email")
  assert.equal(queries[0].where!.direction, "debit")
  assert.equal(queries[0].where!.currency, "CLP")
  assert.equal(queries[0].where!.status, "confirmed")
  assert.equal(queries[0].where!.isInternal, false)
  assert.deepEqual(queries[0].where!.amount, { gt: 0 })
  assert.deepEqual(queries[0].where!.externalId, { not: null })
  assert.deepEqual(queries[0].where!.NOT, { externalId: "" })
  assert.deepEqual(queries[0].where!.reconciliation, { equals: Prisma.DbNull })
  for (const field of [
    "destinationBank",
    "destinationHash",
    "destinationLast4",
    "destinationRutHash",
  ] as const)
    assert.equal(queries[0].where![field], null)
  const account = queries[0].where!.account as Prisma.FinancialAccountWhereInput
  assert.equal(account.accountType, "checking")
  assert.equal(account.currency, "CLP")
  assert.deepEqual(queries[1].cursor, { id: "m-199" })
  assert.equal(queries[1].skip, 1)
})

test("El scan no consulta si el alcance solo tiene créditos u otras monedas", async () => {
  const store = makeTransferHistoryStore({
    transaction: {
      findMany: async () => {
        assert.fail("No debe consultar movimientos de cuentas inelegibles")
      },
    },
  } as unknown as Prisma.TransactionClient)
  assert.deepEqual(
    await store.listMovements("u", {
      ...scope,
      accounts: [
        { ...scope.accounts[0], id: "credit", accountType: "credit_card" },
        { ...scope.accounts[0], id: "usd", currency: "USD" },
      ],
    }),
    []
  )
})

test("El scan conserva las defensas de moneda y pertenencia del bucket", async () => {
  const row = {
    ...movement,
    amount: "12500",
    transactionDate: movement.date,
    bucket: null,
  }
  const store = makeTransferHistoryStore({
    transaction: {
      findMany: async () => [
        row,
        { ...row, id: "usd", currency: "USD" },
        {
          ...row,
          id: "foreign",
          bucket: { userId: "other", accountId: "account" },
        },
        {
          ...row,
          id: "wrong-account",
          bucket: { userId: "u", accountId: "other" },
        },
      ],
    },
  } as unknown as Prisma.TransactionClient)
  assert.deepEqual(
    (await store.listMovements("u", scope)).map((m) => m.id),
    ["m"]
  )
})

for (const [label, ownerRutHash, targets] of [
  ["sin identidades", null, []],
  ["solo RUT", "rut-hash", []],
  [
    "solo destino",
    null,
    [
      {
        bankKey: "bice",
        numberHash: "account-hash",
        last4: "5678",
        accountId: null,
      },
    ],
  ],
  [
    "destino y RUT",
    "rut-hash",
    [
      {
        bankKey: "bice",
        numberHash: "account-hash",
        last4: "5678",
        accountId: null,
      },
    ],
  ],
] as const) {
  test(`La lectura de traspasos limita en DB los candidatos: ${label}`, async (t) => {
    t.mock.method(prisma.userSetting, "findUnique", async () =>
      ownerRutHash ? { value: ownerRutHash } : null
    )
    t.mock.method(prisma.ownTransferTarget, "findMany", async () => targets)
    t.mock.method(prisma.financialAccount, "findMany", async () => [])
    const queries: Prisma.TransactionFindManyArgs[] = []
    t.mock.method(
      prisma.transaction,
      "findMany",
      async (args: Prisma.TransactionFindManyArgs) => {
        queries.push(args)
        return []
      }
    )
    const result = await ownTransferDeps.run("u", false, (store) =>
      store.read()
    )
    assert.deepEqual(result.rows, [])
    if (!ownerRutHash && !targets.length) {
      assert.equal(queries.length, 0)
      return
    }
    assert.equal(queries.length, 1)
    assert.equal(queries[0].where!.userId, "u")
    assert.deepEqual(queries[0].where!.account, { userId: "u" })
    assert.deepEqual(queries[0].where!.OR, [
      ...targets.map((target) => ({
        destinationBank: target.bankKey,
        destinationHash: target.numberHash,
      })),
      ...(ownerRutHash ? [{ destinationRutHash: ownerRutHash }] : []),
    ])
  })
}

test("La lectura incluye la huella completa de una cuenta conectada sin RUT ni destino registrado", async (t) => {
  const previousKey = process.env.BANCOCHILE_ENC_KEY
  process.env.BANCOCHILE_ENC_KEY = "test-own-transfer-read-key-32-characters"
  t.after(() => {
    if (previousKey === undefined) delete process.env.BANCOCHILE_ENC_KEY
    else process.env.BANCOCHILE_ENC_KEY = previousKey
  })
  t.mock.method(prisma.financialAccount, "findMany", async () => [
    {
      id: "connected",
      name: "Corriente",
      externalId: "email:bice:acct:12345678",
      cardLast4: "5678",
      bank: { name: "BICE", provider: "bice", isActive: true },
    },
  ])
  const queries: Prisma.TransactionFindManyArgs[] = []
  t.mock.method(
    prisma.transaction,
    "findMany",
    async (args: Prisma.TransactionFindManyArgs) => {
      queries.push(args)
      return []
    }
  )
  const result = await ownTransferDeps.run("u", false, (store) => store.read())
  const hash = result.directory.accounts[0].numberHash
  assert.ok(hash)
  assert.notEqual(hash, "12345678")
  assert.equal(queries.length, 1)
  assert.deepEqual(queries[0].where!.OR, [
    { destinationBank: "bice", destinationHash: hash },
  ])
})
