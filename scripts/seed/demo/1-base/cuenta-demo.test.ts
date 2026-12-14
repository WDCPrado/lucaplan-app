import assert from "node:assert/strict"
import { test } from "node:test"

process.env.RAILWAY_ENVIRONMENT_NAME = "development"
process.env.LUCA_DEMO = "true"
process.env.SEED_DEMO_FORCE = "1"
const cuenta = { email: "demo@lucaplan.cl", nombre: "Demo Luca" }
let existing: { id: string; role: string } | null = null
const stop = new Error("fin de la prueba")
const user = {
  findUnique: async () => existing,
  create: async ({ data }: { data: { id: string; role: string } }) => {
    assert.equal(data.id, "luca-development-demo")
    assert.equal(data.role, "USER")
    throw stop
  },
  update: () => assert.fail("No debe modificar la cuenta existente"),
}
;(globalThis as unknown as { prisma: unknown }).prisma = { user }
const { seed } = await import("./cuenta-demo.ts")

test("development siembra la demo con una identidad estable sin permisos de administración", async () => {
  existing = null
  await assert.rejects(seed(cuenta), stop)
})

test("ni una resiembra forzada toca a otro usuario ni a una demo admin", async () => {
  for (existing of [{ id: "otra", role: "USER" }, { id: "luca-development-demo", role: "ADMIN" }]) {
    await assert.rejects(seed(cuenta), /cuenta demo/i)
  }
})
