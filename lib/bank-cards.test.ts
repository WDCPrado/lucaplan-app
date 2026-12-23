// Resolvedor de arte de tarjeta. Corre con: node --test lib/bank-cards.test.ts
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { cardBackground, resolveCardArt, variantForType } from "./bank-cards.ts"

test("variante por tipo de cuenta", () => {
  assert.equal(variantForType("checking"), "debito")
  assert.equal(variantForType("credit_card"), "credito")
  assert.equal(variantForType("savings"), null)
  assert.equal(variantForType("wallet"), null)
})

test("resuelve el arte con monograma propio", () => {
  assert.deepEqual(resolveCardArt("Banco de Chile", "checking"), {
    variant: "debito",
    monogram: "Ch",
  })
  assert.deepEqual(resolveCardArt("Banco de Chile", "credit_card"), {
    variant: "credito",
    monogram: "Ch",
  })
})

test("banco sin monograma mapeado cae a iniciales del nombre", () => {
  assert.deepEqual(resolveCardArt("Falabella", "checking"), {
    variant: "debito",
    monogram: "Fa",
  })
})

test("tipo sin tarjeta no tiene arte", () => {
  assert.equal(resolveCardArt("Banco de Chile", "savings"), null)
})

// Modelo: una tarjeta por cuenta del mismo tipo, con su banco real y el fondo que se le asignó.
// Restricciones: mismo banco ⇔ mismo fondo; sobre cada tono, el texto blanco al 85 % contrasta
// ≥ 4,5:1 y el saldo negativo ≥ 3:1 (WCAG AA, texto normal y grande).
type Card = { banco: string; fondo: string }
const DANGER = [255, 162, 162] // --card-art-danger en sRGB

const luminance = (rgb: number[]) =>
  rgb
    .map((c) => c / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)

function restriccionesTarjetas(cards: Card[]): string[] {
  const fails: string[] = []
  cards.forEach((a, i) => {
    for (const b of cards.slice(i + 1)) {
      if (a.banco === b.banco && a.fondo !== b.fondo) fails.push(`${a.banco}: dos colores`)
      if (a.banco !== b.banco && a.fondo === b.fondo)
        fails.push(`${a.banco} y ${b.banco}: mismo color`)
    }
    for (const hex of a.fondo.match(/#[0-9a-f]{6}/g) ?? []) {
      const bg = [1, 3, 5].map((j) => parseInt(hex.slice(j, j + 2), 16))
      const ratio = (text: number[]) => (luminance(text) + 0.05) / (luminance(bg) + 0.05)
      if (ratio(bg.map((c) => 255 * 0.85 + c * 0.15)) < 4.5)
        fails.push(`${a.banco} ${hex}: no se lee el texto`)
      if (ratio(DANGER) < 3) fails.push(`${a.banco} ${hex}: no se lee el saldo negativo`)
    }
  })
  return fails
}

test("Modelo · color de las tarjetas", () => {
  const buenas = [
    { banco: "A", fondo: "#000000" },
    { banco: "A", fondo: "#000000" },
    { banco: "B", fondo: "#000080" },
  ]
  if (!isDeepStrictEqual(restriccionesTarjetas(buenas), []))
    throw new Error("El modelo rechaza una asignación correcta")
  const malas = [
    { banco: "A", fondo: "#000000" },
    { banco: "A", fondo: "#000080" },
    { banco: "B", fondo: "#000000" },
    { banco: "C", fondo: "#ffffff" },
  ]
  if (
    !isDeepStrictEqual(restriccionesTarjetas(malas), [
      "A: dos colores",
      "A y B: mismo color",
      "C #ffffff: no se lee el texto",
      "C #ffffff: no se lee el saldo negativo",
    ])
  )
    throw new Error("El modelo no detecta una asignación incorrecta")
})

// Cómo puede venir escrito cada banco: catálogo de la app y nombres libres de cuentas manuales.
const NOMBRES: Record<string, string[]> = {
  chile: ["Banco de Chile"],
  bice: ["Banco BICE", "BICE"],
  mach: ["MACHBANK", "MACH"],
  santander: ["Santander", "Banco Santander Chile"],
  bci: ["BCI", "Banco Bci"],
  estado: ["Banco Estado", "BancoEstado", "Banco del Estado"],
  itau: ["Itaú", "itau", "Banco Itaú Chile"],
  falabella: ["Banco Falabella", "Falabella", "CMR Falabella"],
  scotiabank: ["Scotiabank", "Scotiabank Chile"],
  "sin color propio": ["Mi banco", "Otro"],
}

for (const [tipo, accountType] of [
  ["débito", "checking"],
  ["crédito", "credit_card"],
])
  test(`cada banco tiene un solo color de ${tipo}, propio y legible, como sea que se escriba`, () => {
    const cards = Object.entries(NOMBRES).flatMap(([banco, nombres]) =>
      nombres.map((nombre) => ({ banco, fondo: cardBackground(nombre, accountType) }))
    )
    assert.deepEqual(restriccionesTarjetas(cards), [])
  })
