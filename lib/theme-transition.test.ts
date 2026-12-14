import assert from "node:assert/strict"
import { test } from "node:test"
import { revealRadius, revealTheme } from "./theme-transition.ts"

test("El cambio de tema cubre las cuatro esquinas desde el icono en móvil y escritorio", () => {
  for (const [x, y, width, height] of [
    [350, 52, 390, 844],
    [1364, 40, 1920, 1080],
    [40, 715, 1280, 800],
  ]) {
    const radius = revealRadius(x, y, width, height)
    const farthest = Math.max(
      ...[0, width].flatMap((a) =>
        [0, height].map((b) => Math.hypot(a - x, b - y))
      )
    )
    assert.ok(radius >= farthest && radius < farthest + 1)
  }
})

test("Con movimiento reducido el cambio es inmediato y no captura la página", () => {
  let applied = 0
  const doc = {
    documentElement: { hasAttribute: () => false },
    startViewTransition: () => assert.fail(),
  }
  const win = { matchMedia: () => ({ matches: true }) }
  Object.assign(globalThis, { document: doc, window: win })
  try {
    revealTheme({} as Element, () => {
      applied++
    })
    assert.equal(applied, 1)
  } finally {
    Reflect.deleteProperty(globalThis, "document")
    Reflect.deleteProperty(globalThis, "window")
  }
})
