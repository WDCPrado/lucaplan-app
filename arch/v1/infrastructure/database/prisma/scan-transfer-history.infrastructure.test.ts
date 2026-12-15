import assert from "node:assert/strict"
import { test } from "node:test"
import { Money } from "../../../domain/finance/money.ts"
import { makeTransferHistoryStore } from "./scan-transfer-history.infrastructure.ts"
import type { Prisma } from "./generated/client.ts"
import type {
  TransferHistoryMovement,
  TransferHistoryScope,
} from "../../../application/finance-use-cases/scan-transfer-history.ts"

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
  const rows = await store.listMovements("u", scope)
  assert.equal(rows.length, 200)
  assert.equal(queries.length, 2)
  assert.equal(queries[0].take, 200)
  assert.deepEqual(queries[1].cursor, { id: "m-199" })
  assert.equal(queries[1].skip, 1)
})
