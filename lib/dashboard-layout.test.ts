import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { readFileSync } from "node:fs"

type Layout = {
  mobile: string[]
  allCategories: boolean
  onlyUncappedClosed: boolean
  desktopPreserved: boolean
  moreMovements: boolean
}

const order = ["movimientos", "presupuestos", "cuentas"]

function restriccionesLayout(expectedOrder: string[], layout: Layout): string[] {
  const errors: string[] = []
  if (layout.mobile.join(",") !== expectedOrder.join(",")) errors.push("orden móvil")
  if (!layout.allCategories) errors.push("categorías ocultas")
  if (!layout.onlyUncappedClosed) errors.push("solo las sin tope parten cerradas")
  if (!layout.desktopPreserved) errors.push("distribución escritorio")
  if (!layout.moreMovements) errors.push("paginación movimientos")
  return errors
}

test("Modelo · solo las categorías sin tope parten cerradas y el orden cambia solo en móvil", () => {
  const factible = { mobile: ["movimientos", "presupuestos", "cuentas"], allCategories: true, onlyUncappedClosed: true, desktopPreserved: true, moreMovements: true }
  if (!isDeepStrictEqual(restriccionesLayout(order, factible), [])) throw new Error("El modelo rechaza el orden acordado")
  const anterior = { ...factible, mobile: ["cuentas", "movimientos", "presupuestos"], allCategories: false }
  if (!isDeepStrictEqual(restriccionesLayout(order, anterior), ["orden móvil", "categorías ocultas"])) throw new Error("El modelo acepta categorías ausentes")
  if (!isDeepStrictEqual(restriccionesLayout(order, { ...factible, onlyUncappedClosed: false }), ["solo las sin tope parten cerradas"])) throw new Error("El modelo acepta plegar otras categorías o abrir las sin tope")
})

function readLayout(dashboard: string): Layout {
  const categorias = dashboard.slice(dashboard.indexOf('id="presupuestos"'), dashboard.indexOf('id="cuentas"'))
  const movimientos = dashboard.slice(dashboard.indexOf('id="movimientos"'), dashboard.indexOf('id="presupuestos"'))
  const [conTope, sinTope = "", ...otrosGrupos] = categorias.split("<details")
  return {
    mobile: [...dashboard.matchAll(/id="(presupuestos|movimientos|cuentas)"/g)].map((m) => m[1]),
    allCategories: /planCategories\.map\(renderExpenseCat\)/.test(categorias) && /outOfPlanCategories\.map\(renderExpenseCat\)/.test(categorias) && !/MoreButton|Collapsible|\.slice\(/.test(categorias),
    onlyUncappedClosed: otrosGrupos.length === 0
      && conTope.includes("planCategories.map(renderExpenseCat)")
      && sinTope.split("</details>")[0].includes("outOfPlanCategories.map(renderExpenseCat)")
      && !/\bopen\b/.test(sinTope.slice(0, sinTope.indexOf("<summary"))),
    desktopPreserved: categorias.includes("@min-[50rem]/home:col-start-1 @min-[72rem]/home:col-start-2")
      && dashboard.includes("@min-[50rem]/home:col-start-2 @min-[50rem]/home:row-span-2 @min-[50rem]/home:row-start-1 @min-[72rem]/home:col-start-3"),
    moreMovements: movimientos.includes("<MoreButton"),
  }
}

test("Inicio conserva las columnas de escritorio y muestra los movimientos del día, las categorías y las cuentas en ese orden en móvil", () => {
  const dashboard = readFileSync(new URL("../components/finance/dashboard.tsx", import.meta.url), "utf8")
  const real = readLayout(dashboard)
  assert.deepEqual(restriccionesLayout(order, real), [])
})
