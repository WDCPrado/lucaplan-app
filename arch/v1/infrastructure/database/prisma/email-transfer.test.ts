import { test } from "node:test"
import assert from "node:assert/strict"
import { Money } from "../../../domain/finance/money.ts"
import { creditOwnTransfers } from "./email-transfer.ts"

const at = (hour: number) => new Date(Date.UTC(2026, 10, 9, hour))
function fixture(
  snapshot: Date,
  cutoff: Date | null = null,
  options: { statement?: boolean; laterDebit?: boolean; income?: boolean } = {}
) {
  const ids = new Set<string>()
  const updates: number[] = []
  const db = {
    financialAccount: {
      findFirstOrThrow: async () => ({
        createdAt: at(8),
        reconciledUntil: cutoff,
        bank: { emailBankLink: { lastBalanceReconciledAt: snapshot } },
        buckets: [
          {
            id: "cash",
            kind: "cash",
            available: 1000,
            limitAmount: 0,
            used: 0,
          },
          ...(options.laterDebit
            ? [
                {
                  id: "line",
                  kind: "overdraft",
                  available: 200,
                  limitAmount: 300,
                  used: 100,
                },
              ]
            : []),
        ],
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
      findMany: async ({ where }: { where: { internalKind?: string } }) =>
        options.statement || (options.income && !where.internalKind)
          ? [{ transactionDate: at(0), amount: 100 }]
          : [],
      findFirst: async ({ where }: { where: { OR: unknown[] } }) => {
        if (!options.laterDebit) return null
        assert.deepEqual(where.OR, [
          { transactionDate: { gt: at(0) } },
          {
            transactionDate: at(0),
            OR: [{ bankReceivedAt: null }, { bankReceivedAt: { gte: at(12) } }],
          },
        ])
        return { id: "purchase" }
      },
      createManyAndReturn: async ({
        data: [data],
        skipDuplicates,
      }: {
        data: { externalId: string; isInternal: boolean; direction: string }[]
        skipDuplicates: boolean
      }) => {
        assert.equal(data.isInternal, true)
        assert.equal(data.direction, "credit")
        assert.equal(skipDuplicates, true)
        if (ids.has(data.externalId)) return []
        ids.add(data.externalId)
        return [{ externalId: data.externalId }]
      },
    },
  }
  const credit = (mode: "review" | "sync" = "review") =>
    creditOwnTransfers(
      db as unknown as Parameters<typeof creditOwnTransfers>[0],
      "user",
      "target",
      [
        {
          sourceBank: "bancochile",
          date: at(0),
          bankReceivedAt: at(12),
          externalId: "email:txn:demo",
          amount: Money.of(100, "CLP"),
        },
      ],
      mode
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

test("El comprobante tardío no vuelve a sumar un abono que ya figura en la cartola del día", async () => {
  const { credit, ids, updates } = fixture(at(8), at(11), { statement: true })
  await credit("sync")
  await assert.rejects(credit(), /mismo importe/)
  assert.equal(ids.size, 0)
  assert.deepEqual(updates, [])
})

test("Un abono posterior al corte que no figura en la cartola sí mueve la caja", async () => {
  const { credit, updates } = fixture(at(8), at(11))
  await credit()
  assert.deepEqual(updates, [1100])
})

test("La revisión exige conciliar si hay línea usada y cargos posteriores al traspaso", async () => {
  const { credit, updates } = fixture(at(8), null, { laterDebit: true })
  await assert.rejects(credit(), /[Cc]oncilia/)
  assert.deepEqual(updates, [])
})

test("Un ingreso conciliado del mismo importe y día no oculta un traspaso propio", async () => {
  const { credit, updates } = fixture(at(8), at(11), { income: true })
  await credit()
  assert.deepEqual(updates, [1100])
})
