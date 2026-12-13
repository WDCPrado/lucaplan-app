import assert from "node:assert/strict"
import test from "node:test"
import { infracciones } from "./arquitectura.ts"

const dominio = "arch/v1/domain/finance/plan.ts"
const aplicacion = "arch/v1/application/finance/plan.ts"

test("el dominio no depende de los casos de uso, ni siquiera para sus tipos", () => {
  for (const codigo of [
    'import { plan } from "@/arch/v1/application/finance/plan"',
    'import type { Plan } from "../../application/finance/plan.ts"',
  ]) {
    assert.equal(infracciones(dominio, codigo).length, 1, codigo)
  }
})

for (const archivo of [dominio, aplicacion]) {
  for (const [destino, codigo] of [
    [
      "infraestructura",
      'import { db } from "../../infrastructure/database/prisma/client.ts"',
    ],
    [
      "infraestructura por alias",
      'export * from "@/arch/v1/infrastructure/auth/login-code"',
    ],
    ["Prisma", 'import type { Prisma } from "@prisma/client"'],
    [
      "presentación",
      'export { getPlan } from "../../presentation/finance/finance-http.ts"',
    ],
    [
      "presentación por alias",
      'import type { Plan } from "@/arch/v1/presentation/finance/finance-http"',
    ],
    [
      "app",
      'const ruta = () => import("../../../../app/api/finance/route.ts")',
    ],
    ["app por alias", 'import "@/app/globals.css"'],
  ]) {
    test(`${archivo} no puede depender de ${destino}`, () => {
      assert.equal(infracciones(archivo, codigo).length, 1, codigo)
    })
  }

  test(`${archivo} puede usar código puro compartido`, () => {
    assert.deepEqual(
      infracciones(archivo, 'import { fecha } from "../../../shared/fecha.ts"'),
      []
    )
  })
}

test("los casos de uso pueden importar el dominio y código puro compartido", () => {
  const codigo = `
    import type { Plan } from "@/arch/v1/domain/finance/plan"
    import { calcular } from "../../domain/finance/plan.ts"
    import { fecha } from "@/arch/shared/fecha"
    // import { db } from "../../infrastructure/database/prisma/client.ts"
  `
  assert.deepEqual(infracciones(aplicacion, codigo), [])
})
