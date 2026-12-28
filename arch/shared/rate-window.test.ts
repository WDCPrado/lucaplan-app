import assert from "node:assert/strict"
import { test } from "node:test"
import { createRateWindow } from "./rate-window.ts"

test("deja pasar hasta el límite por clave, se libera al vencer la ventana y borra las claves vencidas", () => {
  const w = createRateWindow(2, 1000)
  assert.equal(w.take("a", 0), true)
  assert.equal(w.take("a", 10), true)
  assert.equal(w.take("a", 20), false)
  assert.equal(w.take("b", 20), true)
  assert.equal(w.take("a", 1005), true)
  assert.equal(w.take("c", 5000), true)
  assert.equal(w.size(), 1)
})
