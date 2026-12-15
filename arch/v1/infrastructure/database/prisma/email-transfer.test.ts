import { test } from "node:test"
import assert from "node:assert/strict"
import { Money } from "../../../domain/finance/money.ts"
import { creditOwnTransfer } from "./email-transfer.ts"

const at = (hour: number) => new Date(Date.UTC(2026, 10, 9, hour))
function fixture(snapshot: Date, cutoff: Date | null = null) {
  const ids = new Set<string>()
  const updates: number[] = []
  const db = {
    financialAccount: {
      findFirstOrThrow: async () => ({
        createdAt: at(8),
        reconciledUntil: cutoff,
        bank: { emailBankLink: { lastBalanceReconciledAt: snapshot } },
        buckets: [{ id: "cash", available: 1000, limitAmount: 0, used: 0 }],
      }),
      update: async ({ data }: { data: { balance: string } }) => {
        updates.push(Number(data.balance))
      },
    },
    balanceBucket: {
      update: async ({ data }: { data: { available: string } }) => {
        assert.equal(Number(data.available), 1100)
      },
    },
    transaction: {
      createMany: async ({
        data,
        skipDuplicates,
      }: {
        data: { externalId: string; isInternal: boolean; direction: string }
        skipDuplicates: boolean
      }) => {
        assert.equal(data.isInternal, true)
        assert.equal(data.direction, "credit")
        assert.equal(skipDuplicates, true)
        if (ids.has(data.externalId)) return { count: 0 }
        ids.add(data.externalId)
        return { count: 1 }
      },
    },
  }
  const credit = () =>
    creditOwnTransfer(
      db as unknown as Parameters<typeof creditOwnTransfer>[0],
      "user",
      "target",
      "bancochile",
      {
        date: at(0),
        bankReceivedAt: at(12),
        externalId: "email:txn:demo",
        amount: Money.of(100, "CLP"),
      }
    )
  return { ids, updates, credit }
}

test("Reconectar el origen conserva la identidad del abono y no repite el saldo", async () => {
  const { credit, ids, updates } = fixture(at(11))
  await credit()
  await credit()
  assert.deepEqual([...ids], ["email:own:bancochile:email:txn:demo"])
  assert.deepEqual(updates, [1100])
})

test("Al conectar el destino, los traspasos del saldo inicial solo quedan en el historial", async () => {
  const { credit, ids, updates } = fixture(at(12))
  await credit()
  assert.equal(ids.size, 1)
  assert.deepEqual(updates, [])
})

test("Revisar un cargo no agrega abonos a una cuenta ya conciliada", async () => {
  const { credit, ids, updates } = fixture(at(10), at(13))
  await credit()
  assert.equal(ids.size, 0)
  assert.deepEqual(updates, [])
})
