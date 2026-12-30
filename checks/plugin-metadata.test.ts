import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { GET as recurso } from "../app/.well-known/oauth-protected-resource/route.ts"
import { GET as mcp } from "../app/.well-known/oauth-protected-resource/api/mcp/route.ts"
import { pluginTools } from "../lib/schemas/plugin.ts"

function restriccionesPermisos(catalogo: string[], publicados: string[]) {
  const necesarios = new Set([...catalogo, "offline_access"])
  const errores = []
  for (const permiso of necesarios)
    if (!publicados.includes(permiso)) errores.push(`Falta ${permiso}`)
  for (const permiso of publicados)
    if (!necesarios.has(permiso)) errores.push(`Sobra ${permiso}`)
  return errores
}

test("Modelo · el asistente descubre los permisos de las herramientas y la conexión persistente", () => {
  const permisos = ["bank_notices:manage", "offline_access"]
  if (
    !isDeepStrictEqual(
      restriccionesPermisos(["bank_notices:manage"], permisos),
      []
    )
  )
    throw new Error("Se debe poder pedir solo la gestión de avisos")
  if (
    !isDeepStrictEqual(
      restriccionesPermisos(["bank_notices:evidence"], permisos),
      ["Falta bank_notices:evidence", "Sobra bank_notices:manage"]
    )
  )
    throw new Error("Interpretar y gestionar avisos son permisos distintos")
})

test("Dado el catálogo de Luca Plan, cuando un asistente se conecta por cualquiera de las dos direcciones, entonces descubre todos los permisos de las herramientas sin añadir otros accesos", async () => {
  process.env.BETTER_AUTH_URL = "https://luca.example.test"
  process.env.BETTER_AUTH_SECRET = "solo-para-la-prueba-local".repeat(2)
  const catalogo = Object.values(pluginTools).map((tool) => tool.scope)
  for (const leer of [recurso, mcp]) {
    const respuesta = leer()
    const datos = await respuesta.json()
    assert.deepEqual(
      restriccionesPermisos(catalogo, datos.scopes_supported),
      []
    )
    assert.equal(datos.resource, "https://luca.example.test/api/mcp")
    assert.equal(respuesta.headers.get("Cache-Control"), "no-store")
  }
})
