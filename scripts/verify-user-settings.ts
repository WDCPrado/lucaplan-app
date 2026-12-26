// Los ajustes de una persona no cambian los de otra, contra PostgreSQL real (WDC-258).
// Base local desechable y explícita; nunca acepta DATABASE_URL.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
const url = new URL(process.env.USER_SETTINGS_TEST_DATABASE_URL ?? "http://missing")
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/user_settings_test")
  throw new Error("USER_SETTINGS_TEST_DATABASE_URL debe apuntar a la base local aislada user_settings_test")
process.env.DATABASE_URL = url.toString()
const { prisma } = await import("../arch/v1/infrastructure/database/prisma/client.ts")
const { budgetPeriodRepository: period } = await import("../arch/v1/infrastructure/database/prisma/budget-period.infrastructure.ts")
const { paceFrequencyRepository: pace } = await import("../arch/v1/infrastructure/database/prisma/pace.infrastructure.ts")
const { dueReminderRepository: due } = await import("../arch/v1/infrastructure/database/prisma/due-reminder.infrastructure.ts")
const { budgetAlertRepository: alerts } = await import("../arch/v1/infrastructure/database/prisma/budget-alert.infrastructure.ts")
const { userSettingsDeps } = await import("../arch/v1/infrastructure/database/prisma/user-settings.infrastructure.ts")
const { getUserSettingsState } = await import("../arch/v1/application/user-use-cases/user-settings-use-cases.ts")

async function persona(nombre: string) {
  const id = `${nombre}-${crypto.randomUUID()}`
  await prisma.user.create({ data: { id, name: nombre, email: `${nombre}@example.test` } })
  return id
}
async function cuota(userId: string) {
  const bank = await prisma.bank.create({ data: { userId, name: "Banco" } })
  const account = await prisma.financialAccount.create({ data: { userId, bankId: bank.id, name: "Tarjeta", accountType: "credit_card", currency: "CLP" } })
  const category = await prisma.category.create({ data: { userId, name: "Compras", type: "expense" } })
  const plan = await prisma.installmentPlan.create({ data: {
    userId, accountId: account.id, categoryId: category.id, kind: "card", description: "Compra", totalAmount: 1000, installmentsCount: 1, currency: "CLP",
    startDate: new Date("2027-03-05T00:00:00Z"), dayOfMonth: 5,
    items: { create: { index: 1, dueDate: new Date("2027-03-05T00:00:00Z"), amount: 1000 } },
  }, include: { items: true } })
  return async () => (await prisma.installmentItem.findUniqueOrThrow({ where: { id: plan.items[0].id } })).dueDate.toISOString().slice(0, 10)
}
const ajustes = async (userId: string) => {
  const { mode, overrides } = await period.get(userId)
  return { mode, overrides, ritmo: await pace.get(userId), dias: await due.getDays(userId), alertas: (await alerts.list(userId)).map((a) => a.percent) }
}

try {
  assert.equal(await prisma.user.count(), 0, "usa una base desechable y vacía")
  const ana = await persona("ana")
  const luis = await persona("luis")

  // --- La migración reparte lo que todos veían, sin pisar lo que ya es de alguien ---
  await prisma.appSetting.deleteMany()
  await prisma.appSetting.createMany({ data: [
    { key: "budget_period_mode", value: "card_cycle" }, { key: "card_closing:2026-11", value: "2026-11-20" },
    { key: "pace_frequency", value: "daily" }, { key: "due_days", value: "5" }, { key: "integration:secreto", value: "x" },
  ] })
  await prisma.budgetAlert.deleteMany()
  await prisma.budgetAlert.createMany({ data: [{ percent: 90 }, { percent: 50 }] })
  await prisma.userSetting.create({ data: { userId: luis, key: "due_days", value: "7" } })
  const sql = readFileSync(new URL("../prisma/migrations/20261226050000_settings_per_user/migration.sql", import.meta.url), "utf8")
  for (const sentencia of sql.replace(/^--.*$/gm, "").split(";").filter((s) => s.trim())) await prisma.$executeRawUnsafe(sentencia)
  const heredado = { mode: "card_cycle", overrides: { "2026-11": "2026-11-20" }, ritmo: "daily", dias: 5, alertas: [50, 90] }
  assert.deepEqual(await ajustes(ana), heredado)
  assert.deepEqual(await ajustes(luis), { ...heredado, dias: 7 })
  assert.equal(await prisma.userSetting.count({ where: { key: { startsWith: "integration" } } }), 0, "las credenciales no se reparten")
  assert.equal((await getUserSettingsState(userSettingsDeps, ana)).stored, false, "no cuenta como apariencia guardada")

  // --- Una cuenta nueva parte con los valores por defecto ---
  const nueva = await persona("nueva")
  assert.deepEqual(await ajustes(nueva), { mode: "calendar", overrides: {}, ritmo: null, dias: null, alertas: [80, 100] })

  // --- Cambiar todo en una cuenta no toca la otra ---
  const [cuotaAna, cuotaLuis] = [await cuota(ana), await cuota(luis)]
  await period.setMode(ana, "calendar")
  await period.setClosing(ana, 2026, 11, null)
  await period.setClosing(ana, 2027, 3, "2027-03-18")
  await pace.set(ana, "weekly")
  await due.setDays(ana, 0)
  await alerts.save(ana, { percent: 70 })
  await alerts.save(ana, { id: "50", percent: 60 })
  await alerts.delete(ana, "90")
  assert.deepEqual(await ajustes(ana), { mode: "calendar", overrides: { "2027-03": "2027-03-18" }, ritmo: "weekly", dias: 0, alertas: [60, 70] })
  assert.deepEqual(await ajustes(luis), { ...heredado, dias: 7 })
  assert.equal(await cuotaAna(), "2027-03-18", "su cierre mueve su cuota")
  assert.equal(await cuotaLuis(), "2027-03-05", "y no la de la otra persona")

  // --- Quitar todas las alertas se respeta ---
  for (const { id } of await alerts.list(ana)) await alerts.delete(ana, id)
  assert.deepEqual(await alerts.list(ana), [])
  console.log("Ajustes separados por persona: OK")
} finally {
  await prisma.$disconnect()
}
