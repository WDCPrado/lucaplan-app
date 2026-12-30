import { encryptSecret, EMAIL_PURPOSE } from "../../../../arch/v1/infrastructure/crypto/secret-crypto.ts"
import { destinationFields } from "../../../../arch/v1/infrastructure/database/prisma/transfer-identifiers.ts"
import type { DemoContext } from "../1-base/cuenta-demo.ts"

function tokenFalso() {
  const { enc, iv } = encryptSecret("token-de-mentira-solo-demo", EMAIL_PURPOSE)
  return { refreshTokenEnc: enc, refreshTokenIv: iv }
}

export async function seed({ prisma, userId, checkingId }: DemoContext) {
  const bank = await prisma.bank.findFirstOrThrow({
    where: { userId, accounts: { some: { id: checkingId } } },
  })
  await prisma.bank.update({
    where: { id: bank.id },
    data: { provider: "bancochile", connectionMethod: "email", lastSyncedAt: new Date() },
  })
  await prisma.financialAccount.update({
    where: { id: checkingId, userId },
    data: { provider: "bancochile", externalId: "email:bancochile:acct:12345001" },
  })
  const card = await prisma.financialAccount.findFirstOrThrow({
    where: { userId, bankId: bank.id, accountType: "credit_card" },
  })
  await prisma.financialAccount.update({
    where: { id: card.id },
    data: { provider: "bancochile", externalId: `email:bancochile:card:${card.cardLast4}` },
  })
  const cash = await prisma.balanceBucket.findFirstOrThrow({
    where: { userId, accountId: checkingId, kind: "cash" },
  })
  const demoTransfers = [
    { amount: 12000, accountNumber: "98765432", rut: "11111111-1" },
    { amount: 8000, accountNumber: "98765432", rut: "11111111-1" },
    { amount: 3500, accountNumber: "45675432", rut: "6000000-K" },
  ]
  await prisma.transaction.createMany({
    data: demoTransfers.map(({ amount, accountNumber, rut }, i) => ({
      userId,
      accountId: checkingId,
      bucketId: cash.id,
      externalId: "email:txn:DEMO-TRANSFER-" + i,
      origin: "email",
      description: "Transferencia a cuenta MACH",
      transactionDate: new Date(),
      direction: "debit",
      amount,
      currency: "CLP",
      ...destinationFields(userId, { bankKey: "machbank", accountNumber, rut }),
    })),
  })
  const activo = await prisma.emailMailbox.create({
    data: { userId, emailProvider: "outlook", emailAddress: "finanzas.demo@outlook.com", status: "active", ...tokenFalso(), lastSyncedAt: new Date() },
  })
  const receivedAt = new Date()
  await prisma.emailNoticeRead.createMany({
    data: [
      { messageKey: "demo-duda", reason: "conflict", senderBank: "Banco de Chile", issues: ["reader_amount"] },
      { messageKey: "demo-abono", reason: "credit", senderBank: "MACHBANK", amount: "18500" },
      { messageKey: "demo-orden", reason: "order", senderBank: "Banco BICE", amount: "35000" },
    ].map((record, index) => ({
      mailboxId: activo.id,
      ...record,
      receivedAt: new Date(receivedAt.getTime() - index * 3_600_000),
      ...(record.amount && { targetBank: "Banco de Chile", last4: "5001", currency: "CLP", date: receivedAt }),
    })),
  })
  const gmail = await prisma.emailMailbox.create({
    data: { userId, emailProvider: "gmail", emailAddress: "avisos.demo@gmail.com", status: "active", ...tokenFalso() },
  })
  await prisma.emailBankLink.create({
    data: { mailboxId: activo.id, suggestedMailboxId: gmail.id, userId, bankProvider: "bancochile", bankId: bank.id, status: "active", lastBalanceReconciledAt: new Date() },
  })
  await prisma.bankConnectionMethod.create({
    data: { userId, bankProvider: "bancochile", mailboxId: activo.id, method: "email" },
  })
  await prisma.emailMailbox.create({
    data: {
      userId, emailProvider: "outlook", emailAddress: "respaldo.demo@outlook.com", status: "reauth_required",
      ...tokenFalso(), lastError: "La autorización de Outlook expiró o fue revocada.",
    },
  })
}
