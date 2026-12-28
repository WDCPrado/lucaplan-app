import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { bankLetter, usageArc, type UsageArc } from "./movement-badge.ts"

type Categoria = { type: string; limit: number; used: number; committed: number }

function restriccionesUso(c: Categoria, arco: UsageArc | null): string[] {
  if (c.type !== "expense" || c.limit <= 0) return arco ? ["sin tope de gasto no hay uso que dibujar"] : []
  if (!arco) return ["con tope se dibuja el uso"]
  const errores: string[] = []
  const cerca = (a: number, b: number) => Math.abs(a - b) < 1e-6
  if (arco.used < 0 || arco.committed < 0 || arco.used + arco.committed > 100 + 1e-6) errores.push("los tramos caben en una vuelta")
  if (c.used >= c.limit ? arco.used !== 100 : !cerca(arco.used * c.limit, Math.max(0, c.used) * 100)) errores.push("lo gastado manda")
  if (Math.max(0, c.used) + c.committed <= c.limit && !cerca(arco.committed * c.limit, c.committed * 100)) errores.push("lo comprometido se ve si cabe")
  return errores
}

test("Modelo · el borde muestra lo gastado y luego lo comprometido", () => {
  const comida = { type: "expense", limit: 120_000, used: 60_000, committed: 30_000 }
  if (!isDeepStrictEqual(restriccionesUso(comida, { used: 50, committed: 25, label: "" }), []))
    throw new Error("El modelo rechaza un uso correcto")
  if (!isDeepStrictEqual(restriccionesUso(comida, { used: 75, committed: 25, label: "" }), ["lo gastado manda"]))
    throw new Error("El modelo acepta sumar lo comprometido a lo gastado")
})

test("El borde de cada movimiento refleja el uso de su categoría y no aparece sin tope", () => {
  assert.deepEqual(restriccionesUso(
    { type: "expense", limit: 90_000, used: 357_480, committed: 386_626 },
    usageArc({ type: "expense", limit: 90_000, used: 357_480, committed: 386_626 })), [])
  for (const type of ["expense", "income"])
    for (const limit of [0, 1, 3, 90_001])
      for (const used of [-5, 0, 1, 2, 90_000, 90_001, 200_000])
        for (const committed of [0, 1, 50_000]) {
          const c = { type, limit, used, committed }
          assert.deepEqual(restriccionesUso(c, usageArc(c)), [], JSON.stringify(c))
        }
})

test("El uso se dice también en texto, incluso pasado el tope", () => {
  const c = { type: "expense", limit: 100_000, used: 150_000, committed: 0 }
  assert.deepEqual(restriccionesUso(c, usageArc(c)), [])
  assert.equal(usageArc(c)?.label, "150% del tope usado")
  assert.equal(usageArc({ ...c, used: 40_000, committed: 30_000 })?.label, "40% del tope usado y 30% comprometido")
})

test("En un período cerrado lo pendiente no ocupa el borde, igual que en la barra de la categoría", () => {
  const c = { type: "expense", limit: 100_000, used: 40_000, committed: 30_000 }
  assert.deepEqual(restriccionesUso({ ...c, committed: 0 }, usageArc(c, true)), [])
  assert.equal(usageArc(c, true)?.committed, 0)
})

test("La miniatura usa la letra del nombre propio del banco", () => {
  assert.deepEqual(
    ["Banco de Chile", "Banco BICE", "MACHBANK", "BancoEstado", "Banco del Estado", "Global66", "Banco", " itaú "].map(bankLetter),
    ["C", "B", "M", "B", "E", "G", "B", "I"]
  )
})
