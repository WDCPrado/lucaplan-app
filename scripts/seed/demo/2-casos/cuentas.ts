import type { DemoContext } from "../1-base/cuenta-demo.ts"

const LINEA = 1500000
const USADO = 180000

export async function seed({ prisma, userId, checkingId }: DemoContext) {
  const asOf = new Date()
  await prisma.financialAccount.update({
    where: { id: checkingId, userId },
    data: { balance: -USADO },
  })
  const cash = await prisma.balanceBucket.create({
    data: { userId, accountId: checkingId, kind: "cash", currency: "CLP", limitAmount: 0, used: 0, available: 0, asOf },
  })
  await prisma.balanceBucket.create({
    data: { userId, accountId: checkingId, kind: "overdraft", currency: "CLP", limitAmount: LINEA, used: USADO, available: LINEA - USADO, asOf },
  })
  await prisma.transaction.updateMany({
    where: { userId, accountId: checkingId, currency: "CLP", bucketId: null, isInternal: false },
    data: { bucketId: cash.id },
  })
  const [bice, global] = await Promise.all(
    ["Banco BICE", "Global66"].map((name) => prisma.bank.create({ data: { userId, name } }))
  )
  await prisma.financialAccount.createMany({
    data: [
      { userId, bankId: bice.id, name: "Ahorro vacaciones", accountType: "savings", currency: "CLP", balance: 1250000, cardLast4: "3056" },
      { userId, bankId: global.id, name: "Dólares", accountType: "wallet", currency: "USD", balance: 320.5 },
    ],
  })
  const hoy = new Date()
  await prisma.transaction.create({
    data: {
      userId,
      accountId: checkingId,
      transactionDate: new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1)),
      description: "Giro automático línea de crédito",
      amount: USADO,
      currency: "CLP",
      direction: "credit",
      status: "confirmed",
      isInternal: true,
      internalKind: "overdraft_draw",
      bucketId: cash.id,
      origin: "statement",
      reviewed: true,
    },
  })
}
