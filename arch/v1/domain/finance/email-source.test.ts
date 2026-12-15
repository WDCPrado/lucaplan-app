import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"

const cuenta = (ref: string) => ({ kind: "checking", ref }) as const
const tarjeta = (ref: string) => ({ kind: "credit_card", ref }) as const
type Resultado = "same" | "different" | "ambiguous"

// Mismo usuario y banco. Los números de ejemplo fijan la decisión en ambos sentidos.
const casos = [
  ["Una cuenta completa coincide consigo misma", cuenta("91027"), cuenta("91027"), "same"],
  ["Los ceros iniciales no separan dos cuentas completas", cuenta("00091027"), cuenta("91027"), "same"],
  ["Dos cuentas completas pueden terminar igual", cuenta("91027"), cuenta("81027"), "different"],
  ["La terminación sola no confirma el número completo", cuenta("1027"), cuenta("91027"), "ambiguous"],
  ["Un cero al inicio del número completo no convierte la terminación en certeza", cuenta("1027"), cuenta("01027"), "ambiguous"],
  ["Una terminación distinta descarta la cuenta completa", cuenta("0027"), cuenta("91027"), "different"],
  ["Dos avisos con los mismos cuatro dígitos identifican la misma cuenta", cuenta("0027"), cuenta("0027"), "same"],
  ["Dos terminaciones distintas identifican cuentas distintas", cuenta("0027"), cuenta("1027"), "different"],
  ["Los cuatro dígitos de una tarjeta coinciden incluso con ceros iniciales", tarjeta("0027"), tarjeta("0027"), "same"],
  ["Las tarjetas con terminaciones distintas se separan", tarjeta("0027"), tarjeta("1027"), "different"],
  ["Una cuenta y una tarjeta no coinciden aunque compartan cuatro dígitos", cuenta("0027"), tarjeta("0027"), "different"],
] as const

function restricciones(esperado: Resultado, real: Resultado, inverso: Resultado) {
  const errores = []
  if (real !== esperado) errores.push(`Se esperaba ${esperado} y se obtuvo ${real}`)
  if (inverso !== real) errores.push("La comparación depende del orden")
  return errores
}

test("Modelo · una terminación compatible deja la misma duda en ambos sentidos", () => {
  const esperado = casos[3][3]
  if (!isDeepStrictEqual(restricciones(esperado, "ambiguous", "ambiguous"), []))
    throw new Error("1027 podría ser la cuenta 91027")
  if (!isDeepStrictEqual(restricciones(esperado, "same", "ambiguous"), [
    "Se esperaba ambiguous y se obtuvo same",
    "La comparación depende del orden",
  ])) throw new Error("No se detectó una coincidencia injustificada y asimétrica")
})

for (const [nombre, a, b, esperado] of casos) {
  test(nombre, async () => {
    const { compareInstrument } = await import("./email-source.ts")
    assert.deepEqual(restricciones(esperado, compareInstrument(a, b), compareInstrument(b, a)), [])
  })
}
