import type { DemoContext } from "../1-base/cuenta-demo.ts"
import { classifyThirdPartyMovement, registerThirdPartyDeposit } from "../../../../arch/v1/application/finance-use-cases/third-party-fund-use-cases.ts"
import { thirdPartyFundRepository } from "../../../../arch/v1/infrastructure/database/prisma/third-party-fund.infrastructure.ts"

const DAY = 86_400_000

export async function seed({ prisma, userId }: DemoContext) {
  const bank = await prisma.bank.create({ data: { userId, name: "Banco Estado" } })
  const account = await prisma.financialAccount.create({
    data: {
      userId, bankId: bank.id, name: "Corriente compartida", accountType: "checking",
      currency: "CLP", balance: 3700000, cardLast4: "1188",
      buckets: {
        create: [
          { userId, kind: "cash", currency: "CLP", available: 3700000, asOf: new Date() },
          { userId, kind: "overdraft", currency: "CLP", limitAmount: 1000000, used: 0, available: 1000000, asOf: new Date() },
        ],
      },
    },
    include: { buckets: true },
  })
  const cash = account.buckets.find((b) => b.kind === "cash")!
  const deps = { thirdPartyFunds: thirdPartyFundRepository }
  const today = new Date(new Date().toISOString().slice(0, 10))
  const movement = (daysAgo: number, direction: "credit" | "debit", amount: number, description: string) =>
    prisma.transaction.create({
      data: {
        userId, accountId: account.id, bucketId: cash.id, origin: "statement", currency: "CLP", status: "confirmed",
        transactionDate: new Date(today.getTime() - daysAgo * DAY), direction, amount, description,
        creditKind: direction === "credit" ? "income" : null,
      },
    })
  const reserve = async (
    daysAgo: number, amount: number, description: string,
    target: { fundId: string } | { party: string; purpose: string }, evidence: string
  ) => {
    const tx = await movement(daysAgo, amount > 0 ? "credit" : "debit", Math.abs(amount), description)
    return (await classifyThirdPartyMovement(deps, userId, { transactionId: tx.id, ...target, evidence }, "app")).fund.id
  }

  const ana = await reserve(40, 4000000, "Transferencia de Ana Rojas",
    { party: "Ana Rojas", purpose: "Arreglo del techo" }, "Comprobante enviado por Ana")
  await reserve(20, 200000, "Transferencia de Ana Rojas", { fundId: ana }, "Segundo comprobante de Ana")
  await reserve(12, -200000, "Transferencia a Ana Rojas", { fundId: ana }, "Comprobante de la devolución")
  await registerThirdPartyDeposit(deps, userId, {
    accountId: account.id, date: new Date(today.getTime() - 2 * DAY).toISOString().slice(0, 10), amount: 1000000, currency: "CLP",
    description: "Abono de la Junta de Vecinos", party: "Junta de Vecinos", purpose: "Cuotas del año", evidence: "Acta de la junta",
  }, "assistant")
  const pedro = await reserve(50, 80000, "Transferencia de Pedro Soto",
    { party: "Pedro Soto", purpose: "Entradas del concierto" }, "Mensaje de Pedro")
  await reserve(45, -80000, "Transferencia a Pedro Soto", { fundId: pedro }, "Comprobante de la devolución")

  await movement(1, "credit", 250000, "Transferencia de Camila Soto")
  await movement(1, "debit", 150000, "Transferencia a Ana Rojas saldo")
  await movement(1, "debit", 90000, "Ferretería del barrio")
}
