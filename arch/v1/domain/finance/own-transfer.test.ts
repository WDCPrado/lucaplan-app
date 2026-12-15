import assert from "node:assert/strict"
import { test } from "node:test"

// Contrato WDC-208. Identidades y hashes sintéticos, sin datos de personas.
// La importación dentro de cada escenario conserva su nombre si el módulo aún no existe.
const dominio = () => import("./own-transfer.ts")

for (const [entrada, esperado] of [
  [" 11.111.111-1 ", "11111111-1"],
  ["111111111", "11111111-1"],
  ["6.000.000-k", "6000000-K"],
] as const) {
  test(`El RUT ${entrada.trim()} se valida y queda sin puntos, con guion y dígito verificador en mayúscula`, async () => {
    const { normalizeRut } = await dominio()
    assert.equal(normalizeRut(entrada), esperado)
  })
}

for (const entrada of ["", "11.111.111-2", "6.000.000-0", "***11111-1", "sin RUT"]) {
  test(`El RUT inválido ${JSON.stringify(entrada)} no identifica al titular`, async () => {
    const { normalizeRut } = await dominio()
    assert.equal(normalizeRut(entrada), null)
  })
}

for (const [entrada, esperado] of [
  [" 000-98.765 432 ", "98765432"],
  ["00012345", "12345"],
  ["98765432", "98765432"],
] as const) {
  test(`La cuenta ${JSON.stringify(entrada)} conserva solo sus dígitos útiles sin ceros iniciales`, async () => {
    const { normalizeAccount } = await dominio()
    assert.equal(normalizeAccount(entrada), esperado)
  })
}

for (const entrada of ["", "00000", "00001234", "1234", "****98765432", "XXXX98765432", "••••98765432", "12**34567", "cuenta98765432"]) {
  test(`La cuenta incompleta o enmascarada ${JSON.stringify(entrada)} no permite confirmar un destino`, async () => {
    const { normalizeAccount } = await dominio()
    assert.equal(normalizeAccount(entrada), null)
  })
}

for (const [entrada, esperado] of [
  ["Banco de Chile", "bancochile"],
  ["Banco de Chile-Edwards-Credichile", "bancochile"],
  ["MACHBANK", "machbank"],
  ["Banco BCI/MACHBANK", "machbank"],
  [" banco bice ", "bice"],
  ["Banco BCI", null],
  ["BCI", null],
  ["Banco ficticio", null],
  ["", null],
] as const) {
  test(`El banco de destino ${JSON.stringify(entrada)} se resuelve como ${esperado ?? "desconocido"}`, async () => {
    const { destinationBank } = await dominio()
    assert.equal(destinationBank(entrada), esperado)
  })
}

const destino = { bankKey: "bice", numberHash: "hash-cuenta-destino", rutHash: "hash-rut-propio" }
const confirmado = { bankKey: "bice", numberHash: "hash-cuenta-destino", accountId: "cuenta-destino" }
const origen = "cuenta-origen"
const rutPropio = "hash-rut-propio"

test("Una cuenta propia confirmada por banco y hash exactos se reconoce como transferencia propia", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.equal(resolveOwnTransfer(origen, destino, [confirmado], rutPropio), "own")
})

test("La cuenta propia confirmada sigue siendo propia aunque todavía no esté conectada", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.equal(resolveOwnTransfer(origen, destino, [{ ...confirmado, accountId: null }], rutPropio), "own")
})

test("La coincidencia exacta confirmada no necesita que el correo informe el RUT", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.equal(resolveOwnTransfer(origen, { ...destino, rutHash: null }, [confirmado], rutPropio), "own")
})

test("La coincidencia exacta confirmada funciona aunque aún no se haya registrado el RUT del titular", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.equal(resolveOwnTransfer(origen, destino, [confirmado], null), "own")
})

test("El RUT propio sin cuenta confirmada solo sugiere una transferencia propia", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.equal(resolveOwnTransfer(origen, destino, [], rutPropio), "suggest")
})

test("Un hash de cuenta igual en otro banco no confirma el destino aunque el RUT propio permita sugerirlo", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.equal(resolveOwnTransfer(origen, destino, [{ ...confirmado, bankKey: "machbank" }], rutPropio), "suggest")
})

test("El mismo banco con otro hash de cuenta tampoco confirma el destino", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.equal(resolveOwnTransfer(origen, destino, [{ ...confirmado, numberHash: "otro-hash" }], rutPropio), "suggest")
})

test("Sin coincidencia de cuenta ni RUT propio la transferencia permanece como gasto", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.equal(resolveOwnTransfer(origen, { ...destino, rutHash: null }, [], rutPropio), "expense")
  assert.equal(resolveOwnTransfer(origen, { ...destino, rutHash: "hash-rut-ajeno" }, [], rutPropio), "expense")
  assert.equal(resolveOwnTransfer(origen, { ...destino, rutHash: null }, [], null), "expense")
})

test("Un RUT contradictorio impide tratar como propia incluso una cuenta confirmada sin conectar", async () => {
  const { resolveOwnTransfer } = await dominio()
  for (const accountId of ["cuenta-destino", null]) {
    assert.equal(resolveOwnTransfer(origen, { ...destino, rutHash: "hash-rut-ajeno" }, [{ ...confirmado, accountId }], rutPropio), "expense")
  }
})

test("Una transferencia hacia la misma cuenta de origen nunca se confirma como propia", async () => {
  const { resolveOwnTransfer } = await dominio()
  assert.notEqual(resolveOwnTransfer(origen, destino, [{ ...confirmado, accountId: origen }], rutPropio), "own")
})

test("Dos cuentas distintas confirmadas con el mismo banco y hash dejan el destino ambiguo", async () => {
  const { resolveOwnTransfer } = await dominio()
  const otra = { ...confirmado, accountId: "otra-cuenta" }
  for (const targets of [[confirmado, otra], [otra, confirmado]]) {
    assert.notEqual(resolveOwnTransfer(origen, destino, targets, rutPropio), "own")
  }
})

test("Una coincidencia con origen y otra con destino no se resuelve eligiendo la primera", async () => {
  const { resolveOwnTransfer } = await dominio()
  const misma = { ...confirmado, accountId: origen }
  for (const targets of [[misma, confirmado], [confirmado, misma]]) {
    assert.notEqual(resolveOwnTransfer(origen, destino, targets, rutPropio), "own")
  }
})
