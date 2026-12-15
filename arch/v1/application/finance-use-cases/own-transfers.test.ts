import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ownTransfers,
  type TransferDeps,
  type TransferStore,
} from "./own-transfers.ts"
import {
  transferDirectory,
  type TransferRow,
  type TransferTarget,
} from "../../domain/finance/transfer-review.ts"
import { ownTransferActionSchema } from "../../../../lib/own-transfer-schemas.ts"

function fixture() {
  const accounts = [
    {
      id: "chile",
      name: "Corriente",
      bankKey: "bancochile",
      last4: "1122",
      numberHash: "one",
    },
    {
      id: "mach",
      name: "Débito",
      bankKey: "machbank",
      last4: "4444",
      numberHash: null,
    },
  ]
  const targets: TransferTarget[] = []
  const row: TransferRow = {
    id: "tx",
    accountId: "chile",
    source: "Banco de Chile",
    amount: 1000,
    date: new Date("2026-10-14"),
    destination: {
      bankKey: "machbank",
      last4: "1122",
      numberHash: "two",
      rutHash: "owner",
    },
    skipped: false,
    committed: false,
    reconciledUntil: null,
  }
  const rows = [row]
  const reviewed: string[] = []
  const store: TransferStore = {
    read: async () => ({
      directory: transferDirectory(accounts, targets, "owner"),
      rows,
    }),
    register: async (t) => {
      targets.push(t)
    },
    saveRut: async () => {},
    numberHash: (n) => n,
    rutHash: (r) => r,
    review: async (selected, apply) => {
      const ids = selected.map((s) => s.id)
      if (apply) reviewed.push(...ids)
      rows.forEach((r) => {
        if (ids.includes(r.id)) r.skipped = true
      })
    },
  }
  const deps: TransferDeps = {
    run: async (userId, _, fn) => {
      assert.equal(userId, "owner")
      return fn(store)
    },
    scan: async () => {},
  }
  return { deps, rows, targets, reviewed, accounts }
}

test("El RUT solo propone, confirmar antes de conectar no cambia el historial ni expone las huellas", async () => {
  const { deps, reviewed } = fixture()
  const before = await ownTransfers(deps, "owner")
  assert.deepEqual(before.suggestions, [
    { transactionId: "tx", bankKey: "machbank", last4: "1122" },
  ])
  assert.doesNotMatch(JSON.stringify(before), /Hash|owner|two/)
  assert.equal(before.history.length, 0)
  const after = await ownTransfers(deps, "owner", {
    action: "confirm",
    transactionId: "tx",
    accountId: null,
  })
  assert.equal(after.suggestions.length, 0)
  assert.equal(after.history.length, 1)
  assert.deepEqual(reviewed, [])
})
test("No se puede vincular a otro banco, otra persona o una propuesta inexistente", async () => {
  const { deps, targets } = fixture()
  for (const accountId of ["chile", "foreign"])
    await assert.rejects(
      ownTransfers(deps, "owner", {
        action: "confirm",
        transactionId: "tx",
        accountId,
      })
    )
  await assert.rejects(
    ownTransfers(deps, "owner", {
      action: "confirm",
      transactionId: "foreign",
      accountId: null,
    })
  )
  assert.deepEqual(targets, [])
})
test("Al agregar otro banco el número completo conecta el destino pendiente y se revisan solo gastos editables", async () => {
  const { deps, accounts, targets, rows, reviewed } = fixture()
  targets.push({
    bankKey: "machbank",
    numberHash: "two",
    accountId: null,
    last4: "1122",
  })
  accounts[1].numberHash = "two"
  accounts[1].last4 = "1122"
  rows.push(
    {
      ...rows[0],
      id: "cutoff",
      reconciledUntil: new Date("2026-10-15T01:00:00Z"),
    },
    { ...rows[0], id: "loan", committed: true },
    { ...rows[0], id: "skipped", skipped: true }
  )
  const view = await ownTransfers(deps, "owner")
  assert.equal(
    view.targets.find((t) => t.bankKey === "machbank")?.accountId,
    "mach"
  )
  assert.deepEqual(
    view.history.map((h) => h.id),
    ["tx"]
  )
  for (const extra of ["tx", "foreign", "cutoff", "loan", "skipped"])
    await assert.rejects(
      ownTransfers(deps, "owner", {
        action: "review",
        decision: "apply",
        transactionIds: ["tx", extra],
      })
    )
  assert.deepEqual(reviewed, [])
  await ownTransfers(deps, "owner", {
    action: "review",
    decision: "apply",
    transactionIds: ["tx"],
  })
  assert.deepEqual(reviewed, ["tx"])
})
test("Al omitir la revisión se mantiene el gasto y deja de proponerse", async () => {
  const { deps, reviewed } = fixture()
  await ownTransfers(deps, "owner", {
    action: "confirm",
    transactionId: "tx",
    accountId: "mach",
  })
  const view = await ownTransfers(deps, "owner", {
    action: "review",
    transactionIds: ["tx"],
    decision: "skip",
  })
  assert.deepEqual(reviewed, [])
  assert.equal(view.history.length, 0)
})
test("La API rechaza una terminación de tarjeta, un RUT inválido y una revisión vacía", () => {
  for (const action of [
    {
      action: "register",
      accountNumber: "1234",
      bankKey: "machbank",
      accountId: null,
    },
    { action: "rut", rut: "11111111-0" },
    { action: "review", transactionIds: [], decision: "apply" },
  ])
    assert.equal(ownTransferActionSchema.safeParse(action).success, false)
})

test("Dos cuentas del mismo banco con terminaciones idénticas requieren el número completo", async () => {
  const { deps, rows } = fixture()
  rows.push({
    ...rows[0],
    id: "different",
    destination: { ...rows[0].destination, numberHash: "different" },
  })
  const view = await ownTransfers(deps, "owner")
  assert.equal(view.hasAmbiguous, true)
  assert.deepEqual(view.suggestions, [])
  await assert.rejects(
    ownTransfers(deps, "owner", {
      action: "confirm",
      transactionId: "tx",
      accountId: null,
    })
  )
})
