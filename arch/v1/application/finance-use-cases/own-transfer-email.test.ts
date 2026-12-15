import assert from "node:assert/strict"
import { test } from "node:test"
import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import { parseBancoChileEmail } from "./bancochile-email-map.ts"
import { parseBiceEmail } from "./bice-email-map.ts"
import { parseMachbankEmail } from "./machbank-email-map.ts"
import { routeEmail } from "./bank-email-registry.ts"
import { detectCandidates } from "./bancochile-email-candidates.ts"

// Solo plantillas sintéticas. Los parsers se importan de módulos existentes, sin depender del
// nuevo dominio: su rojo debe mostrar la diferencia del evento, no un error de importación.
const ORIGEN = "12345001"
const CUENTA = "000-98.765-432"
const RUT = "11.111.111-1"
const NOMBRE = "Persona Sintética"
const filas = (pares: string[][]) => `<table>${pares.map((celdas) => `<tr>${celdas.map((celda) => `<td>${celda}</td>`).join("")}</tr>`).join("")}</table>`

function mensaje(from: string, subject: string, htmlBody: string): BankEmailMessage {
  return {
    id: "correo-sintetico-208",
    internetMessageId: "<contrato-208@example.test>",
    from,
    subject,
    receivedAt: new Date("2026-12-14T15:00:00Z"),
    htmlBody,
  }
}

const chile = mensaje("serviciodetransferencias@bancochile.cl", "Transferencia a terceros", filas([
  ["Origen"], ["Nº de Cuenta", ORIGEN],
  ["Destino"], ["Nombre y Apellido", NOMBRE], ["Rut", RUT],
  ["Nº de Cuenta", CUENTA], ["Banco", "Banco BCI/MACHBANK"],
  ["Monto", "$12.500"], ["Transacción", "SINTETICA20801"],
]))
const bice = mensaje("reply@info.bice.cl", "Hicimos la transferencia", `<p>Hicimos la transferencia que nos pediste</p>${filas([
  ["Monto", "$12.500"], ["Cuenta de origen"], ["Número de cuenta", ORIGEN],
  ["Cuenta de destino"], ["Nombre", NOMBRE], ["RUT", RUT],
  ["Banco", "Banco de Chile-Edwards-Credichile"], ["Número de cuenta", CUENTA],
  ["Número de operación", "20800001"],
])}`)
const mach = mensaje("no-reply@mail.machbank.cl", `Realizaste una transferencia a ${NOMBRE}`, `<p>Acabas de hacer una transferencia desde tu cuenta principal MACHBANK</p>${filas([
  ["Nombre destinatario", NOMBRE], ["RUT", RUT], ["Banco destino", "Banco BICE"],
  ["Cuenta destino", CUENTA], ["Monto", "$12.500"], ["Código de confirmación", "20800002"],
])}`)

const plantillas = [
  { banco: "Chile", parse: parseBancoChileEmail, mensaje: chile, bankKey: "machbank", instrument: { kind: "checking", ref: ORIGEN } },
  { banco: "BICE", parse: parseBiceEmail, mensaje: bice, bankKey: "bancochile", instrument: { kind: "checking", ref: ORIGEN } },
  { banco: "MACH", parse: parseMachbankEmail, mensaje: mach, bankKey: "bice", instrument: { kind: "primary_checking" } },
]

for (const encabezado of ["Origen", ""]) {
  for (const [origen, ref] of [
    [filas([["Nº de Cuenta", ORIGEN]]), ORIGEN],
    ["<p>Cuenta terminada en 1234</p>", "1234"],
    ["", null],
  ] as const) {
    test(`Chile: Datos del destinatario no aporta candidatos de origen (${encabezado || "sin sección"}, ${ref || "sin cuenta"})`, () => {
      const parsed = parseBancoChileEmail({
        ...chile,
        htmlBody: `${encabezado ? `<p>${encabezado}</p>` : ""}${origen}${filas([
          ["Datos del destinatario"], ["Nombre y Apellido", NOMBRE],
          ["RUT", RUT], ["Nº de Cuenta", "98761234"],
          ["Banco", "Banco BCI/MACHBANK"], ["Monto", "$12.500"],
          ["N° de operación", "20812345"],
        ])}`,
      })
      assert.deepEqual(detectCandidates([parsed]).candidates, ref ? [{
        kind: "checking", ref, last4: ref.slice(-4), movementCount: 1,
      }] : [])
      if (!ref) {
        assert.deepEqual(parsed, { ok: false, reason: "sin_instrumento" })
        return
      }
      assert.ok(parsed.ok)
      assert.deepEqual(parsed.event.instrument, { kind: "checking", ref })
      assert.deepEqual(parsed.event.destination, {
        bankKey: "machbank", accountNumber: "98761234", rut: "11111111-1",
      })
      assert.equal(parsed.event.externalId, "email:tef:20812345")
    })
  }
}

for (const plantilla of plantillas) {
  test(`${plantilla.banco}: la transferencia saliente expone el destino canónico en memoria y mantiene el cargo en su origen`, () => {
    const parsed = plantilla.parse(plantilla.mensaje)
    assert.ok(parsed.ok, "La plantilla saliente debe producir un evento")
    assert.equal(parsed.event.kind, "expense")
    assert.equal(parsed.event.source, "transferencia")
    assert.equal(parsed.event.amount.toString(), "12500 CLP")
    assert.deepEqual(parsed.event.instrument, plantilla.instrument)
    assert.deepEqual(parsed.event.destination, {
      bankKey: plantilla.bankKey,
      accountNumber: "98765432",
      rut: "11111111-1",
    })
    assert.doesNotMatch(parsed.event.description, /11111111|11\.111\.111|98765|98\.765|example\.test/)
  })

  test(`${plantilla.banco}: un RUT con dígito verificador inválido queda nulo sin inventar titular`, () => {
    const parsed = plantilla.parse({ ...plantilla.mensaje, htmlBody: plantilla.mensaje.htmlBody.replace(RUT, "11.111.111-2") })
    assert.ok(parsed.ok)
    assert.deepEqual(parsed.event.destination, { bankKey: plantilla.bankKey, accountNumber: "98765432", rut: null })
  })

  test(`${plantilla.banco}: una cuenta enmascarada no produce un destino confirmable ni reemplaza el origen`, () => {
    const parsed = plantilla.parse({ ...plantilla.mensaje, htmlBody: plantilla.mensaje.htmlBody.replace(CUENTA, "****98765432") })
    assert.ok(parsed.ok)
    assert.deepEqual(parsed.event.instrument, plantilla.instrument)
    assert.equal(parsed.event.destination, undefined)
  })
}

for (const [banco, parse, original, subject] of [
  ["Chile", parseBancoChileEmail, chile, "Aviso de transferencia de fondos"],
  ["BICE", parseBiceEmail, bice, "Recibiste una transferencia"],
  ["MACH", parseMachbankEmail, mach, `Recibiste una transferencia de ${NOMBRE}`],
] as const) {
  test(`${banco}: una transferencia recibida se ignora aunque incluya todos los datos del destino`, () => {
    const htmlBody = original.htmlBody.replace("Acabas de hacer una transferencia desde tu cuenta principal MACHBANK", "Acabas de recibir una transferencia")
    assert.deepEqual(parse({ ...original, subject, htmlBody }), { ok: false, reason: "abono_ignorado" })
  })
}

test("MACH: un cuerpo de transferencia recibida con asunto saliente tampoco crea gasto ni destino", () => {
  assert.deepEqual(parseMachbankEmail({ ...mach, htmlBody: mach.htmlBody.replace("Acabas de hacer", "Acabas de recibir") }), { ok: false, reason: "plantilla_desconocida" })
})

const compraLegacy = mensaje("contacto@mail.somosmach.com", "Tu compra con MACH 📲", filas([
  ["Comercio", "Comercio Sintético"], ["Monto (moneda original)", "$ 1 USD"],
  ["Monto CLP", "$ 943"], ["Tarjeta", "Visa Débito"],
  ["Últimos 4 dígitos de la tarjeta", "5678"], ["Fecha y hora", "14-12-2026 12:00"],
  ["Identificador Visa", "20800003"],
]))

test("La compra MACH legacy del remitente somosmach se enruta a MACHBANK", () => {
  assert.equal(routeEmail(compraLegacy)?.key, "machbank")
})

test("La compra MACH legacy conserva el formato Visa Débito, usa el monto CLP y no inventa destino", () => {
  const parsed = parseMachbankEmail(compraLegacy)
  assert.ok(parsed.ok)
  assert.equal(parsed.event.kind, "expense")
  assert.equal(parsed.event.source, "cargo_cuenta")
  assert.equal(parsed.event.amount.toString(), "943 CLP")
  assert.deepEqual(parsed.event.instrument, { kind: "checking", ref: "5678" })
  assert.equal(parsed.event.description, "Comercio Sintético")
  assert.equal(parsed.event.paymentTarget, null)
  assert.equal(parsed.event.externalId, "email:txn:20800003")
  assert.equal(parsed.event.destination, undefined)
})

test("El comprobante MACH con celdas en negrita identifica el banco y el número de destino", () => {
  const result = parseMachbankEmail({ ...mach, htmlBody: [
    "Acabas de hacer una transferencia desde tu **cuenta principal MACHBANK**",
    "RUT | **11.111.111-1**", "Banco destino | **Banco de Chile**",
    "Cuenta destino | **98765432**", "Monto | **$12.500**",
  ].join("\n") })
  assert.ok(result.ok)
  assert.deepEqual(result.event.destination, {bankKey:"bancochile",accountNumber:"98765432",rut:"11111111-1"})
})

test("El aviso de BICE identifica a MACHBANK aunque separe las marcas con guion", () => {
  const result = parseBiceEmail({...bice,htmlBody:bice.htmlBody.replace("Banco de Chile-Edwards-Credichile","Banco BCI - MACHBANK")})
  assert.ok(result.ok)
  assert.equal(result.event.destination?.bankKey, "machbank")
})
