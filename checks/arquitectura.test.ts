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

const compartido = "arch/shared/fecha.ts"
const ruta = "app/api/finance/route.ts"

test("shared no depende de ninguna capa versionada ni de la app", () => {
  for (const codigo of [
    'import type { Plan } from "../v1/domain/finance/plan.ts"',
    'export * from "@/arch/v2/application/plan"',
    'type Db = typeof import("@/arch/v1/infrastructure/database/prisma/client")',
    "const cargar = () => import(`../v2/presentation/plan.ts`)",
    'import "@/app/globals.css"',
  ]) {
    assert.equal(infracciones(compartido, codigo).length, 1, codigo)
  }
  assert.deepEqual(infracciones(compartido, 'export * from "./today.ts"'), [])
})

test("el dominio puede usar sus tipos y los contratos de esquemas compartidos", () => {
  const codigo = `
    import type { Plan } from "./tipos.ts"
    import type { Clave } from "../../../../lib/integration-settings-schemas.ts"
    import { type Entrada } from "@/lib/schemas/plan"
    export { type Respuesta } from "@/lib/schemas/plan"
  `
  assert.deepEqual(infracciones(dominio, codigo), [])
  assert.equal(
    infracciones(dominio, 'import { validar } from "@/lib/schemas/plan"')
      .length,
    1
  )
})

test("los casos de uso pueden validar y reutilizar cálculos y otros casos de uso", () => {
  const codigo = `
    import { z } from "zod"
    import { createHash } from "node:crypto"
    import { sumar } from "@/lib/plan-total"
    export { guardar } from "./guardar.ts"
  `
  assert.deepEqual(infracciones(aplicacion, codigo), [])
})

test("la red y los archivos se acceden mediante adaptadores", () => {
  for (const archivo of [dominio, aplicacion, compartido]) {
    for (const codigo of [
      'import { readFile } from "node:fs/promises"',
      'const fs = require("fs")',
      'await fetch("https://example.com")',
      'globalThis.fetch("/api")',
    ]) {
      assert.equal(infracciones(archivo, codigo).length, 1, codigo)
    }
    assert.deepEqual(infracciones(archivo, "await port.fetch()"), [])
  }
})

test("el dominio no lee el entorno ni escribe en consola", () => {
  const codigo = `
    // console.error(process.env.CLAVE)
    const ejemplo = "fetch('/api')"
    const valor = process.env.CLAVE
    console.log(valor)
  `
  const errores = infracciones(dominio, codigo)
  assert.deepEqual(
    errores.map((e) => e.linea),
    [4, 5]
  )
})

test("la ruta no puede acceder directamente al cliente Prisma", () => {
  for (const codigo of [
    'import { prisma as db } from "@/arch/v1/infrastructure/database/prisma/client"',
    'export * from "../../../arch/v1/infrastructure/database/prisma/client.ts"',
    'const cliente = import("@/arch/v2/infrastructure/database/prisma/generated/client")',
    'import { PrismaClient } from "@prisma/client"',
    "const db = new PrismaClient()",
    "await prisma.transaction.findMany()",
  ]) {
    assert.equal(infracciones(ruta, codigo).length, 1, codigo)
  }
})

test("la ruta puede componer adaptadores y recibir dependencias armadas", () => {
  const codigo = `
    import { pushDeps } from "@/arch/v1/infrastructure/database/prisma/push-deps"
    import { repo } from "../../../arch/v1/infrastructure/database/prisma/finance.infrastructure.ts"
    import { financeDeps } from "@/arch/v1/presentation/finance/finance-http"
  `
  assert.deepEqual(infracciones(ruta, codigo), [])
})

test("se omiten las pruebas y el código generado", () => {
  for (const archivo of [
    "arch/v1/domain/plan.test.ts",
    "arch/v1/domain/plan.spec.ts",
    "arch/v1/domain/__tests__/plan.ts",
    "arch/v1/domain/generated/plan.ts",
  ]) {
    assert.deepEqual(infracciones(archivo, 'import "@prisma/client"'), [])
  }
})

test("una ruta JavaScript tampoco accede a Prisma", () => {
  assert.equal(infracciones("app/api/demo/route.js", "prisma.user.findMany()").length, 1)
})

test("los casos de uso no leen el entorno o la red mediante utilidades de cliente", () => {
  for (const archivo of ["push", "pr-demo"]) {
    assert.equal(infracciones(aplicacion, `import "@/lib/${archivo}"`).length, 1)
  }
})
