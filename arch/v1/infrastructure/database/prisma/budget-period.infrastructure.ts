import { PERIOD_MODES, type BudgetPeriodRepository } from "../../../domain/finance/budget-period.domain.ts"
import { closingOf, type ClosingOverrides, type PeriodMode } from "../../../../shared/billing-cycle.ts"
import { prisma } from "./client.ts"
import { userSettingRepository } from "./user-settings.infrastructure.ts"
import type { Prisma } from "./generated/client.ts"

const MODE_KEY = "budget_period_mode"
const CLOSING_PREFIX = "card_closing:"
const closingKey = (year: number, month: number) => `${CLOSING_PREFIX}${year}-${String(month).padStart(2, "0")}`

export async function budgetPeriodSettings(db: Pick<Prisma.TransactionClient, "userSetting" | "holiday">, userId: string) {
  const [rows, days] = await Promise.all([
    db.userSetting.findMany({ where: { userId, OR: [{ key: MODE_KEY }, { key: { startsWith: CLOSING_PREFIX } }] } }),
    db.holiday.findMany({ select: { date: true } }),
  ])
  let mode: PeriodMode = "calendar"
  const overrides: ClosingOverrides = {}
  for (const row of rows) {
    if (row.key === MODE_KEY) {
      if ((PERIOD_MODES as readonly string[]).includes(row.value)) mode = row.value as PeriodMode
    } else overrides[row.key.slice(CLOSING_PREFIX.length)] = row.value
  }
  return { mode, overrides, holidays: days.map(row => row.date.toISOString().slice(0, 10)) }
}

// Solo pendientes de tarjeta de esa persona en el mes de facturación; conserva todos los movimientos históricos.
export async function realignPendingCardItems(
  db: Prisma.TransactionClient,
  userId: string,
  { overrides, holidays }: Awaited<ReturnType<typeof budgetPeriodSettings>>,
  year: number,
  month: number
) {
  const date = new Date(closingOf(year, month, overrides, holidays).date)
  const start = new Date(Date.UTC(year, month - 1, 1))
  const end = new Date(Date.UTC(year, month, 1))
  return db.installmentItem.updateMany({
    where: { dueDate: { gte: start, lt: end, not: date }, paidOutsideApp: false, transaction: { is: null }, plan: { kind: "card", userId } },
    data: { dueDate: date },
  })
}

export const budgetPeriodRepository: BudgetPeriodRepository = {
  get: (userId) => budgetPeriodSettings(prisma, userId),
  setMode: (userId, mode) => userSettingRepository.upsert(userId, { [MODE_KEY]: mode }),
  async setClosing(userId, year, month, date) {
    await prisma.$transaction(async db => {
      const key = closingKey(year, month)
      if (date === null) await db.userSetting.deleteMany({ where: { userId, key } })
      else await db.userSetting.upsert({ where: { userId_key: { userId, key } }, create: { userId, key, value: date }, update: { value: date } })
      await realignPendingCardItems(db, userId, await budgetPeriodSettings(db, userId), year, month)
    }, { isolationLevel: "Serializable" })
  },
}
