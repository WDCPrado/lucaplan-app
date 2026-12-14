// Adapter Postgres del port RecurringTemplateRepository. Mapea Prisma Decimal ↔ Money; el dominio
// no ve Prisma. El comprometido del período es una Transaction `pending`: NO ajusta el saldo de la
// cuenta (no se ha cobrado). La idempotencia por (plantilla, período) la impone el índice único
// (recurringTemplateId, periodKey), no una comprobación previa sujeta a carrera.
import { Prisma, type RecurringTemplate as TemplateRow } from "./generated/client.ts"
import { prisma } from "./client.ts"
import { Money, type CurrencyCode } from "../../../domain/finance/money.ts"
import { BANK_ORIGINS, type Direction } from "../../../domain/finance/finance.domain.ts"
import {
  canPayPeriod,
  InvalidRecurringTemplateError,
  PERIODICITIES,
  isFromBank,
  isPossibleRecurringPayment,
  periodsAround,
  recognizesLinkedCharge,
  sameFrequency,
  type Periodicity,
  type RecurringTemplate,
  type RecurringTemplateRepository,
} from "../../../domain/finance/recurring.domain.ts"

// «No vino del banco» en un where: ni aviso de correo ni fila de cartola (una alta de cartola no
// trae externalId, así que externalId null ya no basta).
const NOT_FROM_BANK = { origin: { notIn: [...BANK_ORIGINS] } }

const periodSelect = {
  id: true, status: true, origin: true, transactionDate: true, description: true,
  recurringMatchConfirmed: true, categoryId: true,
} as const

function toPeriodTransaction(row: Prisma.TransactionGetPayload<{ select: typeof periodSelect }>) {
  return {
    id: row.id,
    categoryId: row.categoryId,
    status: row.status,
    isManual: !isFromBank(row),
    date: row.transactionDate,
    description: row.description,
    recurringMatchConfirmed: row.recurringMatchConfirmed,
  }
}

function toTemplate(row: TemplateRow): RecurringTemplate {
  const currency = row.currency as CurrencyCode
  return {
    id: row.id,
    userId: row.userId,
    accountId: row.accountId,
    categoryId: row.categoryId,
    label: row.label,
    description: row.description,
    direction: row.direction as Direction,
    baseAmount: Money.of(row.baseAmount.toString(), currency),
    currency,
    tolerancePct: row.tolerancePct,
    periodicity: row.periodicity as Periodicity,
    dayOfMonth: row.dayOfMonth,
    startDate: row.startDate,
    endDate: row.endDate ?? null,
    isActive: row.isActive,
    url: row.url ?? null,
  }
}

// Aborta el $transaction de `attachImportedMovement` para revertirlo; afuera se vuelve `false`.
class NotAttached extends Error {}

function pendingValues(template: RecurringTemplate) {
  return {
    accountId: template.accountId,
    categoryId: template.categoryId,
    amount: template.baseAmount.toDecimalString(),
    currency: template.baseAmount.currency,
    description: template.label,
  }
}

export const recurringTemplateRepository: RecurringTemplateRepository = {
  async listByUser(userId) {
    return (
      await prisma.recurringTemplate.findMany({
        where: { userId, periodicity: { in: [...PERIODICITIES] } },
        orderBy: { createdAt: "asc" },
      })
    ).map(toTemplate)
  },
  async listActiveByUser(userId) {
    return (
      await prisma.recurringTemplate.findMany({
        where: { userId, isActive: true, periodicity: { in: [...PERIODICITIES] } },
        orderBy: { createdAt: "asc" },
      })
    ).map(toTemplate)
  },
  async listAllActive() {
    return (
      await prisma.recurringTemplate.findMany({
        where: { isActive: true, periodicity: { in: [...PERIODICITIES] } },
        orderBy: { createdAt: "asc" },
      })
    ).map(toTemplate)
  },
  async findById(id) {
    const row = await prisma.recurringTemplate.findUnique({ where: { id } })
    return row ? toTemplate(row) : null
  },
  async create(input, source) {
    return prisma.$transaction(async (db) => {
      const template = await db.recurringTemplate.create({
        data: {
          userId: input.userId,
          accountId: input.accountId,
          categoryId: input.categoryId,
          label: input.label,
          description: input.description,
          direction: input.direction,
          baseAmount: input.baseAmount.toDecimalString(),
          currency: input.baseAmount.currency,
          tolerancePct: input.tolerancePct,
          periodicity: input.periodicity,
          dayOfMonth: input.dayOfMonth,
          startDate: input.startDate,
          endDate: input.endDate,
          url: input.url,
        },
      })
      if (source) {
        const { count } = await db.transaction.updateMany({
          where: {
            id: source.id, userId: input.userId,
            accountId: input.accountId, currency: input.baseAmount.currency,
            direction: input.direction, status: "confirmed", isInternal: false,
            description: input.description,
            recurringTemplateId: null, installmentItemId: null,
          },
          data: {
            categoryId: template.categoryId, recurringTemplateId: template.id,
            periodKey: source.periodKey, reviewed: true,
          },
        })
        if (!count)
          throw new InvalidRecurringTemplateError("El movimiento de origen ya no está disponible")
      }
      return toTemplate(template)
    })
  },
  async update(input) {
    return prisma.$transaction(async (db) => {
      const template = await db.recurringTemplate.update({
        where: { id: input.id },
        data: {
          accountId: input.accountId,
          categoryId: input.categoryId,
          label: input.label,
          // `description` (clave de match) NO se escribe: es inmutable desde el front.
          direction: input.direction,
          baseAmount: input.baseAmount.toDecimalString(),
          currency: input.baseAmount.currency,
          tolerancePct: input.tolerancePct,
          periodicity: input.periodicity,
          dayOfMonth: input.dayOfMonth,
          startDate: input.startDate,
          endDate: input.endDate,
          isActive: input.isActive,
          url: input.url,
        },
      })
      const updated = toTemplate(template)
      // Las reservas generadas siguen a la plantilla. Un pago real o manual conserva sus datos.
      await db.transaction.updateMany({
        where: { recurringTemplateId: input.id, status: "pending", origin: "system" },
        data: pendingValues(updated),
      })
      return updated
    })
  },
  async dropCommittedOutsideValidity(template) {
    // Solo lo comprometido: un movimiento confirmado es un cobro real, aunque hoy caiga fuera.
    const { count } = await prisma.transaction.deleteMany({
      where: {
        recurringTemplateId: template.id,
        status: "pending",
        OR: [
          { transactionDate: { lt: template.startDate } },
          ...(template.endDate
            ? [{ transactionDate: { gt: template.endDate } }]
            : []),
        ],
      },
    })
    return count
  },
  async delete(id) {
    await prisma.$transaction(async (db) => {
      // Lo confirmado se conserva sin vínculo (es historia real); lo comprometido se va con ella.
      await db.transaction.deleteMany({
        where: { recurringTemplateId: id, status: "pending" },
      })
      await db.transaction.updateMany({
        where: { recurringTemplateId: id },
        data: { recurringTemplateId: null, periodKey: null, recurringMatchConfirmed: false },
      })
      await db.recurringTemplate.delete({ where: { id } })
    })
  },
  async setCategory(templateId, categoryId) {
    await prisma.$transaction(async (db) => {
      await db.recurringTemplate.update({
        where: { id: templateId },
        data: { categoryId },
      })
      // Los comprometidos del período aún no cobrados siguen a la plantilla; lo confirmado no.
      await db.transaction.updateMany({
        where: { recurringTemplateId: templateId, status: "pending" },
        data: { categoryId },
      })
    })
  },
  async materializePeriod(template, periodKey, date) {
    await returnMisplacedCharge(template, periodKey)
    const existing = await prisma.transaction.findFirst({
      where: { recurringTemplateId: template.id, periodKey },
    })
    if (existing) return { transactionId: existing.id, created: false }
    try {
      // Al cambiar la frecuencia, el pendiente de la misma fecha conserva su identidad.
      const pending = await prisma.transaction.findFirst({
        where: {
          userId: template.userId, recurringTemplateId: template.id, transactionDate: date,
          status: "pending", origin: "system", periodKey: { not: periodKey },
        },
        select: { id: true, periodKey: true },
      })
      if (pending?.periodKey && !sameFrequency(pending.periodKey, template.periodicity)) {
        const { count } = await prisma.transaction.updateMany({
          where: { ...pending, recurringTemplateId: template.id, status: "pending", origin: "system" },
          data: { periodKey, ...pendingValues(template) },
        })
        if (count) return { transactionId: pending.id, created: false }
      }
      const row = await prisma.transaction.create({
        data: {
          userId: template.userId,
          ...pendingValues(template),
          recurringTemplateId: template.id,
          periodKey,
          transactionDate: date,
          direction: template.direction,
          status: "pending", // comprometido: no cuenta como gasto ni mueve el saldo
          reviewed: true, // ya tiene la categoría de la plantilla: fuera del triage y de la IA
          origin: "system", // comprometido generado; el banco lo confirma después
          creditKind: template.direction === "credit" ? "income" : null,
        },
      })
      return { transactionId: row.id, created: true }
    } catch {
      // Carrera con otra corrida del cron: el único de BD ya lo creó. Devolvemos ese.
      const row = await prisma.transaction.findFirstOrThrow({
        where: { recurringTemplateId: template.id, periodKey },
      })
      return { transactionId: row.id, created: false }
    }
  },
  async findPeriodTransaction(templateId, periodKey) {
    const row = await prisma.transaction.findFirst({
      where: { recurringTemplateId: templateId, periodKey },
      select: periodSelect,
    })
    return row ? toPeriodTransaction(row) : null
  },
  async findPeriodTransactions(userId, periods) {
    const rows = await prisma.transaction.findMany({
      where: { userId, OR: periods },
      select: { ...periodSelect, recurringTemplateId: true, periodKey: true, amount: true, currency: true },
    })
    const byPeriod = new Map(rows.map(row => [
      `${row.recurringTemplateId}:${row.periodKey}`,
      {
        ...toPeriodTransaction(row),
        amount: Money.of(row.amount.toString(), row.currency as CurrencyCode),
      },
    ]))
    return periods.map(p => byPeriod.get(`${p.recurringTemplateId}:${p.periodKey}`) ?? null)
  },
  async listOpenPeriods(templateId) {
    const rows = await prisma.transaction.findMany({
      where: {
        recurringTemplateId: templateId,
        periodKey: { not: null },
        OR: [{ status: "pending" }, { status: "confirmed", ...NOT_FROM_BANK }],
      },
      select: { periodKey: true, status: true },
    })
    // Confirmado y en este where = no vino del banco: la marca manual.
    return rows.flatMap((r) =>
      r.periodKey ? [{ periodKey: r.periodKey, isManual: r.status === "confirmed" }] : []
    )
  },
  async setPeriodPaid(templateId, periodKey, paid) {
    const { count } = await prisma.transaction.updateMany({
      where: {
        recurringTemplateId: templateId,
        periodKey,
        status: paid ? "pending" : "confirmed",
        // Deshacer solo alcanza a lo confirmado a mano. La comprobación del use-case da el error
        // legible; esta hace que una carrera no pueda revertir un cargo real igualmente.
        ...(paid ? {} : NOT_FROM_BANK),
      },
      // Monto y fecha se conservan: el comprometido ya los tiene, y los reales los fija el correo.
      data: { status: paid ? "confirmed" : "pending" },
    })
    return count > 0
  },
  async attachImportedMovement(transactionId, template, periodKey, confirmation) {
    return prisma
      .$transaction(async (db) => {
        const confirmedMovement = confirmation?.movement
        if (confirmation) {
          // La plantilla pudo cambiar desde la elección. Durante el vínculo se mantiene estable.
          const [current] = await db.$queryRaw<TemplateRow[]>`
            SELECT * FROM "recurring_template"
            WHERE id = ${template.id} AND "userId" = ${template.userId} FOR SHARE`
          if (
            !current ||
            confirmation.movement.id !== transactionId ||
            !isPossibleRecurringPayment(confirmation.movement, toTemplate(current), periodKey, confirmation.today)
          )
            return false
        }
        const committed = await db.transaction.findFirst({
          where: { recurringTemplateId: template.id, periodKey },
        })
        const bankCharge =
          committed !== null && committed.status !== "pending" && isFromBank(committed)
        if (bankCharge && recognizesLinkedCharge(committed, template)) return false
        if (committed && committed.id !== transactionId) {
          // Si otro vínculo ganó la carrera, no se toca la fila que lo cerró.
          const where = {
            id: committed.id, userId: template.userId, recurringTemplateId: template.id,
            periodKey, updatedAt: committed.updatedAt, recurringMatchConfirmed: false,
          }
          // La creación de reembolsos bloquea la misma fila. Tras esperar su commit,
          // el DELETE debe ver los vínculos nuevos antes de intentar borrar en cascada.
          if (!bankCharge) {
            await db.$queryRaw`SELECT id FROM "transaction"
              WHERE id = ${committed.id} AND "userId" = ${template.userId} FOR UPDATE`
          }
          // Solo el vínculo histórico por monto vuelve al triage. El comprometido o la marca
          // manual se consumen para no contar el gasto dos veces.
          const removed = bankCharge
            ? await db.transaction.updateMany({
                where,
                data: { recurringTemplateId: null, periodKey: null, reviewed: false },
              })
            : await db.transaction.deleteMany({
                where: {
                  ...where,
                  reimbursementsPaid: { none: {} },
                  reimbursementsReceived: { none: {} },
                },
              })
          if (!removed.count) return false
        }
        const { count } = await db.transaction.updateMany({
          // El importe, la fecha, la glosa y la identidad reales se comprueban sin reescribirlos.
          where: {
            id: transactionId,
            userId: template.userId,
            recurringTemplateId: null,
            installmentItemId: null,
            ...(confirmedMovement && {
              accountId: confirmedMovement.accountId,
              categoryId: confirmedMovement.categoryId,
              amount: confirmedMovement.amount.toDecimalString(),
              currency: confirmedMovement.amount.currency,
              direction: confirmedMovement.direction,
              transactionDate: confirmedMovement.date,
              description: confirmedMovement.description,
              origin: confirmedMovement.origin,
              externalId: confirmedMovement.externalId,
              status: confirmedMovement.status,
              isInternal: confirmedMovement.isInternal,
            }),
          },
          data: {
            categoryId: template.categoryId,
            recurringTemplateId: template.id,
            recurringMatchConfirmed: !!confirmedMovement,
            periodKey,
            status: "confirmed",
            reviewed: true,
          },
        })
        // Movimiento inexistente o de otra plantilla: se revierte el borrado del comprometido.
        if (count === 0) throw new NotAttached()
        // Recurrente planificada (sin clave de match): el primer cobro real vinculado le da su
        // clave, para que los próximos se reconozcan solos. Nunca pisa una clave ya fijada.
        if (!template.description.trim()) {
          const tx = await db.transaction.findUniqueOrThrow({
            where: { id: transactionId },
            select: { description: true },
          })
          await db.recurringTemplate.updateMany({
            where: { id: template.id, description: "" },
            data: { description: tx.description },
          })
        }
        return true
      })
      .catch((e) => {
        if (e instanceof NotAttached) return false
        // Carrera con `materializePeriod`: abrió el mismo período entre la lectura y el vínculo
        // (único plantilla+período). No se vincula: el movimiento queda para triage.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false
        throw e
      })
  },
}

// WDC-179: el vínculo viejo guardaba un cargo en el período siguiente (el del 4-oct en noviembre,
// con vencimiento el 5). Si el período tiene un cargo del banco que no lo puede pagar, vuelve al
// período que sí paga: el más antiguo de la ventana de su fecha (`periodsAround`, ya dentro de
// vigencia). Sin ninguno, no se mueve. El destino debe estar vacío o tener solo su comprometido (se
// borra: es el lugar que ocupa el cargo). Un cargo real ahí no se pisa, ni una fila confirmada a mano:
// puede ser la marca «Ya lo pagué» o el movimiento manual de origen de la plantilla, y borrarla
// perdería un movimiento real. Entonces el cargo se queda y solo la lectura
// (`periodTransactionPaying`) lo trata como no pagado. Solo cambia `periodKey`: monto, fecha y saldos
// quedan igual. Idempotente: corregido, ya no hay nada que mover.
async function returnMisplacedCharge(template: RecurringTemplate, periodKey: string) {
  const misplaced = (
    row: { status: string; origin: string; transactionDate: Date } | null
  ) =>
    row !== null &&
    row.status === "confirmed" &&
    isFromBank(row) &&
    !canPayPeriod(template, periodKey, row.transactionDate)
  const select = { id: true, status: true, origin: true, transactionDate: true } as const
  // La corrección histórica nunca desplaza una decisión explícita, ni al editar el vencimiento.
  const where = { recurringTemplateId: template.id, periodKey, recurringMatchConfirmed: false }
  // Lo normal es que no haya nada que mover: se lee fuera de la transacción y solo se abre si hace falta.
  const first = await prisma.transaction.findFirst({ where, select })
  if (!first || !misplaced(first)) return
  const target = periodsAround(template, first.transactionDate)[0]?.periodKey
  if (!target || target === periodKey) return
  await prisma
    .$transaction(async (db) => {
      // Se vuelve a leer: otra corrida pudo corregirlo o el correo cambiar el período entretanto.
      const row = await db.transaction.findFirst({ where, select })
      if (!row || row.id !== first.id || !misplaced(row)) return
      const occupant = await db.transaction.findFirst({
        where: { recurringTemplateId: template.id, periodKey: target },
        select: { id: true, status: true },
      })
      if (occupant && occupant.status !== "pending") return
      if (occupant)
        await db.transaction.deleteMany({ where: { id: occupant.id, status: "pending" } })
      await db.transaction.update({ where: { id: row.id, ...where }, data: { periodKey: target } })
    })
    .catch((e) => {
      // Cambió el origen o se ocupó el destino. La transacción también restaura el pendiente.
      if (e instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2025"].includes(e.code)) return
      throw e
    })
}
