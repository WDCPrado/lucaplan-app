import { fetchHolidays } from "../../http/holidays/boostr.ts"
import { prisma } from "./client.ts"
import { budgetPeriodSettings, realignPendingCardItems } from "./budget-period.infrastructure.ts"
import { runFollowIncome } from "./follow-income.infrastructure.ts"
import { todayKey } from "../../../../shared/today.ts"

export async function syncHolidays() {
  const year = Number(todayKey().slice(0, 4))
  // Ambas respuestas se validan antes de escribir. Un fallo no borra el último calendario.
  const calendars = await Promise.all([fetchHolidays(year), fetchHolidays(year + 1)])
  const count = await prisma.$transaction(async db => {
    for (const day of calendars.flat()) {
      await db.holiday.upsert({ where: { date: new Date(day.date) }, create: { date: new Date(day.date), name: day.name }, update: { name: day.name } })
    }
    let adjusted = 0
    // El cierre corregido es de cada persona: sus cuotas se mueven con el suyo.
    const owners = await db.installmentPlan.findMany({
      where: { kind: "card", completedAt: null }, distinct: ["userId"], select: { userId: true },
    })
    for (const { userId } of owners) {
      const settings = await budgetPeriodSettings(db, userId)
      for (const y of [year, year + 1])
        for (let month = 1; month <= 12; month++)
          adjusted += (await realignPendingCardItems(db, userId, settings, y, month)).count
    }
    return adjusted
  }, { isolationLevel: "Serializable", timeout: 60000 })
  await runFollowIncome()
  return { holidays: calendars.flat().length, adjusted: count }
}
