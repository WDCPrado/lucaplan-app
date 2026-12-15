import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { originalBankMovement } from "./reconciliation-original.ts"

const aviso = {
  date: "2026-10-30", description: "VIAJE", amount: 3271, currency: "CLP", direction: "debit",
}

function restriccionesOriginal(esperado: typeof aviso | null, real: typeof aviso | null) {
  if (isDeepStrictEqual(esperado, real)) return []
  return [esperado ? "Cambió la compra original" : "Se inventó un aviso"]
}

test("Modelo · solo queda como referencia el aviso previo a la primera corrección", () => {
  if (!isDeepStrictEqual(restriccionesOriginal(aviso, { ...aviso }), []))
    throw new Error("El aviso completo debe poder compararse")
  if (!isDeepStrictEqual(restriccionesOriginal(aviso, { ...aviso, amount: 3272 }), ["Cambió la compra original"]))
    throw new Error("No se detectó un peso de diferencia")
  if (!isDeepStrictEqual(restriccionesOriginal(null, aviso), ["Se inventó un aviso"]))
    throw new Error("Un alta sin aviso no tiene original")
})

test("Cada corrección conserva los datos de la primera compra sin exponer otros campos", () => {
  let registro: unknown = { ...aviso, categoryId: "categoría" }
  for (let i = 0; i < 200; i++) {
    registro = { original: registro, bankPostingDate: "2026-11-02" }
    assert.deepEqual(restriccionesOriginal(aviso, originalBankMovement(registro)), [])
  }
})

test("Una cartola sin aviso o con datos incompletos no produce una coincidencia", () => {
  for (const registro of [
    null,
    { bankPostingDate: aviso.date },
    { original: { original: null } },
    { original: { ...aviso, amount: null } },
    { original: { ...aviso, currency: "desconocida" } },
    { original: { ...aviso, description: null } },
  ]) {
    assert.deepEqual(restriccionesOriginal(null, originalBankMovement(registro)), [])
  }
})
