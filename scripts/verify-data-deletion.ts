// Desconectar, volver a conectar y borrar la cuenta contra PostgreSQL real.
// Base local desechable y explícita; nunca acepta DATABASE_URL.
import assert from "node:assert/strict"
const url = new URL(process.env.DATA_DELETION_TEST_DATABASE_URL ?? "http://missing")
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/data_deletion_test")
  throw new Error("DATA_DELETION_TEST_DATABASE_URL debe apuntar a la base local aislada data_deletion_test")
process.env.DATABASE_URL = url.toString()
const { prisma } = await import("../arch/v1/infrastructure/database/prisma/client.ts")
const { emailSetupStore } = await import("../arch/v1/infrastructure/database/prisma/email-connection.infrastructure.ts")
const { dataDeletionRepository: deletions } = await import("../arch/v1/infrastructure/database/prisma/data-deletion.infrastructure.ts")
const { accountRepository, balanceBucketRepository, bankRepository } = await import("../arch/v1/infrastructure/database/prisma/finance.infrastructure.ts")
const { readDirectory } = await import("../arch/v1/infrastructure/database/prisma/own-transfer.infrastructure.ts")
const { numberHash } = await import("../arch/v1/infrastructure/database/prisma/transfer-identifiers.ts")
const { getCurrentLiquidity, listAccounts } = await import("../arch/v1/application/finance-use-cases/finance-read.ts")
const { deletionDate } = await import("../arch/v1/domain/privacy/data-deletion.domain.ts")
const { Money } = await import("../arch/v1/domain/finance/money.ts")

const clp = (n: number) => Money.of(n, "CLP")
const reads = { accounts: accountRepository, banks: bankRepository, balanceBuckets: balanceBucketRepository }
const dia = (d: string) => new Date(`${d}T00:00:00Z`)

async function persona(nombre: string) {
  const id = `${nombre}-${crypto.randomUUID()}`
  await prisma.user.create({ data: { id, name: nombre, email: `${nombre}@example.test` } })
  return id
}

async function conectar(userId: string, ref: string, avisos: [string, string, number][], caja: number, corte: string) {
  const mailbox = await prisma.emailMailbox.create({
    data: { userId, emailProvider: "gmail", emailAddress: `${userId}@example.test`, refreshTokenEnc: "x", refreshTokenIv: "x" },
  })
  const link = await prisma.emailBankLink.create({ data: { userId, mailboxId: mailbox.id, bankProvider: "machbank" } })
  await prisma.bankConnectionMethod.create({ data: { userId, bankProvider: "machbank", mailboxId: mailbox.id, method: "email" } })
  await emailSetupStore.confirmSetup({
    linkId: link.id, userId, bankProvider: "machbank", bankName: "MACHBANK", snapshotAt: new Date(corte),
    accounts: [{
      key: "checking", externalId: `email:machbank:acct:${ref}`, name: "Cuenta Corriente", accountType: "checking",
      currency: "CLP", balance: clp(caja), cardLast4: ref.slice(-4), card: { cardType: "debito", brand: null },
      buckets: [{ kind: "cash", currency: "CLP", limitAmount: clp(0), used: clp(0), available: clp(caja) }],
    }],
    movements: avisos.map(([id, fecha, monto]) => ({
      accountKey: "checking", bucketKind: "cash" as const, externalId: id, date: dia(fecha), description: id,
      amount: clp(monto), direction: "debit" as const, status: "confirmed" as const, isInternal: false,
      bankReceivedAt: new Date(`${fecha}T15:00:00Z`),
    })),
  })
  return { link, mailbox }
}

const descripciones = async (userId: string) =>
  (await prisma.transaction.findMany({ where: { userId }, orderBy: { description: "asc" } })).map((t) => t.description)

try {
  assert.equal(await prisma.user.count(), 0, "usa una base desechable y vacía")
  const ana = await persona("ana")
  const luis = await persona("mariana") // su correo contiene el de ana: borrar a una no puede tocar a la otra

  // --- Desconectar oculta sin borrar ---
  const primera = await conectar(ana, "4321", [["a1", "2026-11-10", 1000], ["a2", "2026-11-20", 2000]], 50000, "2026-11-21T12:00:00Z")
  await conectar(luis, "4321", [["l1", "2026-11-10", 700]], 9000, "2026-11-21T12:00:00Z")
  const [cuenta] = await accountRepository.listByUser(ana)
  const categoria = await prisma.category.create({ data: { userId: ana, name: "Comida", type: "expense" } })
  await prisma.transaction.updateMany({ where: { userId: ana, description: "a1" }, data: { categoryId: categoria.id } })
  await prisma.recurringTemplate.create({ data: {
    userId: ana, accountId: cuenta.id, categoryId: categoria.id, description: "plan", label: "Plan", direction: "debit",
    baseAmount: 1000, currency: "CLP", periodicity: "monthly", dayOfMonth: 5, startDate: dia("2026-11-01"),
  } })
  // Una cartola conciliada hasta el 25-11 dejó un cargo que el correo también avisó.
  await prisma.transaction.create({ data: {
    userId: ana, accountId: cuenta.id, transactionDate: dia("2026-11-24"), description: "cartola", amount: 3000,
    currency: "CLP", direction: "debit", status: "confirmed", origin: "statement", reconciliation: { token: "x" },
  } })
  // El mismo día del corte: el aviso llegó después, así que solo lo distingue el movimiento mismo.
  await prisma.transaction.create({ data: {
    userId: ana, accountId: cuenta.id, transactionDate: dia("2026-11-25"), description: "tarde", amount: 5500,
    currency: "CLP", direction: "debit", status: "confirmed", origin: "statement", reconciliation: { token: "x" },
  } })
  // Una cuenta manual en el mismo banco no se oculta con la conexión.
  await prisma.financialAccount.create({ data: { userId: ana, bankId: cuenta.bankId, name: "Efectivo", accountType: "wallet", currency: "CLP" } })
  await prisma.ownTransferTarget.create({ data: { userId: ana, bankKey: "machbank", numberHash: "hash", last4: "4321", accountId: cuenta.id } })
  await prisma.financialAccount.update({ where: { id: cuenta.id }, data: { reconciledUntil: new Date("2026-11-25T12:00:00Z") } })

  assert.equal((await getCurrentLiquidity(reads, ana)).activeCash, 50000)
  await emailSetupStore.disconnectLink(ana, primera.link.id, primera.mailbox.id)
  await prisma.emailMailbox.delete({ where: { id: primera.mailbox.id } })
  assert.deepEqual((await listAccounts(reads, ana)).map((a) => a.name), ["Efectivo"], "solo se oculta la cuenta desconectada")
  // Un banco que numera su cuenta la reconoce sin que nadie la haya registrado como propia.
  const chile = await prisma.bank.create({ data: { userId: ana, name: "Banco de Chile", provider: "bancochile", connectionMethod: "email" } })
  await prisma.financialAccount.create({ data: { userId: ana, bankId: chile.id, name: "Corriente", accountType: "checking", currency: "CLP", provider: "bancochile", externalId: "email:bancochile:acct:12345001" } })
  const aChile = async () => {
    const directorio = await readDirectory(prisma, ana)
    const hash = numberHash(ana, "12345001")
    const conectada = directorio.accounts.some((a) => a.numberHash === hash)
    return { conectada, propia: directorio.targets.some((t) => t.numberHash === hash) }
  }
  assert.equal((await aChile()).conectada, true)
  await prisma.bank.update({ where: { id: chile.id }, data: { isActive: false } })
  assert.deepEqual(await aChile(), { conectada: false, propia: true }, "desconectada sigue siendo propia")
  await prisma.bank.delete({ where: { id: chile.id } })
  const propio = (await readDirectory(prisma, ana)).targets.find((t) => t.numberHash === "hash")
  assert.ok(propio && propio.accountId === null, "transferirse a la cuenta desconectada no es un gasto")
  assert.equal((await getCurrentLiquidity(reads, ana)).activeCash, 0, "su saldo viejo no cuenta")
  assert.deepEqual(await descripciones(ana), ["a1", "a2", "cartola", "tarde"], "los movimientos se conservan")
  assert.equal((await listAccounts(reads, luis)).length, 1)

  // --- Volver a conectar recupera la historia sin duplicar ---
  await conectar(ana, "4321", [
    ["a1", "2026-11-10", 1000], // ya estaba
    ["a3", "2026-11-24", 3000], // lo cubrió la cartola
    ["tarde", "2026-11-25", 5500], // la cartola ya lo trajo: se enlaza
    ["a4", "2026-12-02", 4000], // llegó mientras estaba desconectada
  ], 40000, "2026-12-03T12:00:00Z")
  assert.deepEqual(await descripciones(ana), ["a1", "a2", "a4", "cartola", "tarde"])
  const vuelta = (await listAccounts(reads, ana)).find((a) => a.name !== "Efectivo")!
  assert.equal(vuelta.id, cuenta.id, "vuelve la misma cuenta")
  assert.equal((await getCurrentLiquidity(reads, ana)).activeCash, 40000, "con el saldo recién confirmado")
  assert.equal(await prisma.bank.count({ where: { userId: ana, accounts: { none: {} } } }), 0, "sin bancos vacíos de sobra")
  assert.equal(await prisma.balanceBucket.count({ where: { userId: ana } }), 1)
  const a1 = await prisma.transaction.findFirstOrThrow({ where: { userId: ana, description: "a1" } })
  assert.equal(a1.categoryId, categoria.id, "conserva la categoría elegida")

  // --- Borrar la cuenta ---
  const pedido = new Date("2026-12-26T02:30:00Z")
  const [una, dos] = await Promise.all([1, 2].map(() => deletions.request(ana, pedido, deletionDate(pedido))))
  assert.equal(una.id, dos.id, "dos toques a la vez dejan una sola solicitud")
  assert.ok(await deletions.cancel(ana))
  assert.equal(await deletions.cancel(ana), null)
  const solicitud = await deletions.request(ana, pedido, deletionDate(pedido))
  const antes = new Date("2027-01-25T02:29:59Z")
  const vencida = new Date("2027-01-25T02:30:00Z")
  assert.deepEqual(await deletions.listDue(antes), [])
  assert.equal(await deletions.erase(solicitud, antes), false)
  assert.equal((await listAccounts(reads, ana)).length, 2)

  // Dos administran y ambas piden borrarse: la segunda no puede dejar la instalación sola.
  await prisma.user.updateMany({ data: { role: "ADMIN" } })
  assert.equal(await deletions.isLastAdmin(luis), true, "quien ya se va no cuenta como reemplazo")
  await prisma.user.update({ where: { id: luis }, data: { role: "USER" } })
  await assert.rejects(deletions.erase(solicitud, new Date("2027-01-25T02:30:00Z")), /única persona/)
  assert.equal((await listAccounts(reads, ana)).length, 2, "si no procede, no se borra nada")
  await prisma.user.update({ where: { id: luis }, data: { role: "ADMIN" } })

  // Lo que no nace con la conexión: sesión, código de acceso, avisos, plan y plugin.
  await prisma.session.create({ data: { id: "s1", token: "t1", userId: ana, expiresAt: vencida } })
  for (const nombre of ["ana", "mariana"])
    await prisma.verification.create({ data: { id: nombre, identifier: `sign-in-otp-${nombre}@example.test`, value: "x", expiresAt: vencida } })
  await prisma.pushSubscription.create({ data: { userId: ana, endpoint: "https://push.example.test/1", p256dh: "x", auth: "x" } })
  await prisma.monthlyBudget.create({ data: { userId: ana, mode: "calendar", year: 2026, month: 12, globalLimit: 1 } })
  await prisma.pluginOperation.create({ data: { userId: ana, clientId: "c", operationId: "o", toolName: "t", inputHash: "h", status: "done" } })
  await prisma.pluginGrantRevocation.create({ data: { userId: ana, clientId: "c", revokedAt: pedido } })
  await prisma.bankReconciliation.create({ data: { userId: ana, accountId: cuenta.id, token: "k", input: {}, result: {} } })
  await prisma.userSetting.create({ data: { userId: ana, key: "theme", value: "dark" } })

  assert.deepEqual((await deletions.listDue(vencida)).map((s) => s.id), [solicitud.id])
  assert.equal(await deletions.erase(solicitud, vencida), true)
  assert.equal(await deletions.erase(solicitud, vencida), false, "no se ejecuta dos veces")

  // Toda tabla con userId, también las que se agreguen después: ninguna conserva filas suyas.
  const tablas = await prisma.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'userId' AND table_name <> 'data_deletion_request'`
  assert.ok(tablas.length > 20)
  const con = async (userId: string) => {
    const llenas: string[] = []
    for (const { table_name } of tablas) {
      const [{ n }] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM "${table_name}" WHERE "userId" = $1`, userId)
      if (n) llenas.push(table_name)
    }
    return llenas
  }
  assert.deepEqual(await con(ana), [], "quedaron datos después de borrar")
  assert.equal(await prisma.user.count({ where: { id: ana } }), 0)
  assert.deepEqual((await prisma.verification.findMany()).map((v) => v.id), ["mariana"])
  assert.deepEqual(await descripciones(luis), ["l1"], "la otra persona conserva lo suyo")
  assert.equal(await prisma.dataDeletionRequest.count({ where: { userId: ana, completedAt: { not: null } } }), 1, "queda la constancia")
  console.log("Desconexión, reconexión y borrado de cuenta: OK")
} finally {
  await prisma.$disconnect()
}
