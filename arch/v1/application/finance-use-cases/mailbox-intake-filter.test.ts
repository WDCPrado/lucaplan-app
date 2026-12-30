import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import { eligibleSubject } from "./mailbox-intake.ts"

const asuntos = [
  ...[
    "Ofertas de pago de tarjeta de crédito",
    "Promociones de pago de tarjeta de crédito",
    "Pago de tarjeta de crédito - Descuentos exclusivos",
    "Pago de tarjeta de crédito - Claves de seguridad",
    "Simulaciones de pago de línea de crédito",
    "Pago de tarjeta de crédito - Códigos de seguridad",
  ].map((subject) => ({ bank: "bancochile", subject, accepted: false })),
  { bank: "bice", subject: "Enviamos tu pago a El Clavel", accepted: true },
  { bank: "bice", subject: "Enviamos tu pago a La Oferta", accepted: true },
  {
    bank: "bancochile",
    subject: "Línea de crédito - Pago efectuado",
    accepted: true,
  },
  {
    bank: "bancochile",
    subject: "Tarjeta de crédito - Pago efectuado",
    accepted: true,
  },
  { bank: "bice", subject: "Hicimos la transferencia", accepted: true },
  { bank: "machbank", subject: "Tu compra con MACH", accepted: true },
  { bank: "bice", subject: "Oferta de pago a comercios", accepted: false },
  {
    bank: "bice",
    subject: "Promoción: Enviamos tu pago a La Oferta",
    accepted: false,
  },
  {
    bank: "bice",
    subject: "Enviamos tu pago a Servipag - Alerta de fraude",
    accepted: false,
  },
  {
    bank: "bice",
    subject: "Enviamos tu pago a Servipag - Clave de seguridad",
    accepted: false,
  },
  {
    bank: "bice",
    subject: "Enviamos tu pago a Servipag - Descuento especial",
    accepted: false,
  },
  {
    bank: "bice",
    subject: "Clave para confirmar el pago de tarjeta de crédito",
    accepted: false,
  },
  {
    bank: "bancochile",
    subject: "Pago de tarjeta de crédito - Código de seguridad",
    accepted: false,
  },
  {
    bank: "bancochile",
    subject: "Pago de tarjeta de crédito - Alerta de fraude",
    accepted: false,
  },
  {
    bank: "bancochile",
    subject: "Oferta de pago de tarjeta de crédito",
    accepted: false,
  },
  {
    bank: "bancochile",
    subject: "Simulación de pago de línea de crédito",
    accepted: false,
  },
  {
    bank: "machbank",
    subject: "Tu compra con MACH - descuento",
    accepted: false,
  },
  {
    bank: "desconocido",
    subject: "Enviamos tu pago a El Clavel",
    accepted: false,
  },
]

function restriccionesAsunto(esperado: boolean, real: boolean) {
  if (esperado && !real) return ["Se descartó un aviso de pago válido"]
  if (!esperado && real)
    return ["Se autorizó publicidad, seguridad o un emisor desconocido"]
  return []
}

test("Modelo · los avisos de pago pasan y la publicidad y seguridad quedan fuera", () => {
  if (!isDeepStrictEqual(restriccionesAsunto(true, true), []))
    throw new Error("El pago válido debe poder leerse")
  if (
    !isDeepStrictEqual(restriccionesAsunto(true, false), [
      "Se descartó un aviso de pago válido",
    ])
  )
    throw new Error("El nombre del comercio no debe ocultar un pago")
  if (
    !isDeepStrictEqual(restriccionesAsunto(false, true), [
      "Se autorizó publicidad, seguridad o un emisor desconocido",
    ])
  )
    throw new Error("La publicidad y los avisos de seguridad no son pagos")
})

for (const { bank, subject, accepted } of asuntos) {
  test(`${bank}: ${subject} ${accepted ? "permite leer el aviso" : "queda fuera de la lectura"}`, () => {
    assert.deepEqual(
      restriccionesAsunto(accepted, eligibleSubject(bank, subject)),
      []
    )
  })
}
