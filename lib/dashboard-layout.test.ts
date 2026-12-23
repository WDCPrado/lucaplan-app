import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { readFileSync } from "node:fs"

type Layout = {
  mobile: string[]
  allCategories: boolean
  desktopPreserved: boolean
  moreMovements: boolean
}

const order = ["presupuestos", "movimientos", "cuentas"]

function restriccionesLayout(expectedOrder: string[], layout: Layout): string[] {
  const errors: string[] = []
  if (layout.mobile.join(",") !== expectedOrder.join(",")) errors.push("orden móvil")
  if (!layout.allCategories) errors.push("categorías ocultas")
  if (!layout.desktopPreserved) errors.push("distribución escritorio")
  if (!layout.moreMovements) errors.push("paginación movimientos")
  return errors
}

test("Modelo · las categorías están visibles y el orden cambia solo en móvil", () => {
  const factible = { mobile: ["presupuestos", "movimientos", "cuentas"], allCategories: true, desktopPreserved: true, moreMovements: true }
  if (!isDeepStrictEqual(restriccionesLayout(order, factible), [])) throw new Error("El modelo rechaza el orden acordado")
  const anterior = { ...factible, mobile: ["cuentas", "movimientos", "presupuestos"], allCategories: false }
  if (!isDeepStrictEqual(restriccionesLayout(order, anterior), ["orden móvil", "categorías ocultas"])) throw new Error("El modelo acepta categorías plegadas")
})

function readLayout(dashboard: string): Layout {
  const categorias = dashboard.slice(dashboard.indexOf('id="presupuestos"'), dashboard.indexOf('id="movimientos"'))
  const movimientos = dashboard.slice(dashboard.indexOf('id="movimientos"'), dashboard.indexOf('id="cuentas"'))
  return {
    mobile: [...dashboard.matchAll(/id="(presupuestos|movimientos|cuentas)"/g)].map((m) => m[1]),
    allCategories: /planCategories\.map\(renderExpenseCat\)/.test(categorias) && /outOfPlanCategories\.map\(renderExpenseCat\)/.test(categorias) && !/MoreButton|Collapsible|\.slice\(/.test(categorias),
    desktopPreserved: /@min-\[50rem\]\/home:order-last/.test(categorias)
      && dashboard.includes("@min-[50rem]/home:col-start-1 @min-[50rem]/home:row-start-2")
      && dashboard.includes("@min-[50rem]/home:col-start-2 @min-[50rem]/home:row-start-2"),
    moreMovements: movimientos.includes("<MoreButton"),
  }
}

test("Inicio conserva las columnas de escritorio y expone las categorías antes de movimientos y cuentas en móvil", () => {
  const dashboard = readFileSync(new URL("../components/finance/dashboard.tsx", import.meta.url), "utf8")
  const real = readLayout(dashboard)
  assert.deepEqual(restriccionesLayout(order, real), [])
})
