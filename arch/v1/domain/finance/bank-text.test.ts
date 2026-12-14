import assert from "node:assert/strict"
import { test } from "node:test"
import { equivalentBankText } from "./bank-text.ts"

test("la glosa admite cargo, tildes, separadores y el mes final sin borrar el número del servicio", () => {
  assert.ok(equivalentBankText(" Cargo: CAFÉ-360 04/30 ", "Café 360"))
  assert.ok(!equivalentBankText("Cargo: CAFÉ-360 04/30", "Café 720"))
  assert.ok(equivalentBankText("Seguro360", "Seguro 360"))
  assert.ok(!equivalentBankText("Seguro360", "Seguro720"))
  assert.ok(!equivalentBankText("Seguro 360", "Seguro"))
  assert.ok(!equivalentBankText("Seguro 360", "Otro Seguro 360"))
  assert.ok(!equivalentBankText(" ", "..."))
})

test("Pago Préstamo equivale al aviso de crédito de consumo con o sin número, en ambos sentidos", () => {
  for (const aviso of [
    "Pago cuota 3 de crédito de consumo",
    "Pago de cuota de crédito de consumo",
  ]) {
    assert.ok(equivalentBankText("Pago Préstamo", aviso))
    assert.ok(equivalentBankText(aviso, "PAGO PRESTAMO"))
  }
})

test("el alias de préstamo no iguala dos cuotas distintas ni otros pagos", () => {
  const aviso = "Pago cuota 3 de crédito de consumo"
  assert.ok(!equivalentBankText(aviso, "Pago cuota 4 de crédito de consumo"))
  assert.ok(!equivalentBankText(aviso, "Pago Préstamo 4"))
  assert.ok(!equivalentBankText(aviso, "Pago de línea de crédito"))
})

test("una fracción de cuota no se ignora como si fuese el mes", () => {
  assert.equal(
    equivalentBankText(
      "Seguro 360 Cuota 03/12",
      "Cargo Seguro 360 Cuota 04/12"
    ),
    false
  )
})
