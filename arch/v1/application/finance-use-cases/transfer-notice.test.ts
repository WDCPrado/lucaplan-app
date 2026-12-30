import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { readTransferNotice } from "./transfer-notice.ts"

function restriccionesDestino(esperado: string, obtenido: string) {
  if (esperado === "sin abono" && ["review", "skip"].includes(obtenido))
    return []
  return esperado === obtenido
    ? []
    : ["El aviso cambió de cuenta o dio por recibida una orden"]
}

test("Modelo · el aviso solo identifica la cuenta receptora y el estado que consta en el cuerpo", () => {
  if (
    !isDeepStrictEqual(restriccionesDestino("orden Chile", "orden Chile"), [])
  )
    throw new Error("Se conservó la orden")
  if (
    !isDeepStrictEqual(restriccionesDestino("orden Chile", "abono MACH"), [
      "El aviso cambió de cuenta o dio por recibida una orden",
    ])
  )
    throw new Error("La orden no prueba el depósito")
})

function leer(from: string, subject: string, htmlBody: string) {
  const r = readTransferNotice({
    id: "a",
    internetMessageId: null,
    from,
    subject,
    htmlBody,
    receivedAt: new Date("2026-12-29T14:00:00Z"),
  })
  if (r.kind !== "transfer") return r.kind
  const t = r.transfer
  return [
    t.bank,
    t.ref,
    t.state,
    t.amount.toString(),
    t.date.toISOString().slice(0, 10),
  ].join(" ")
}
const mach = "no-reply@mail.machbank.cl"
const titulo = "Recibiste una transferencia de Persona"
const recibida =
  "Acabas de recibir una transferencia. Fecha 21/12/2026. Banco destino BANCO DE CHILE-EDWARDS-CREDICHILE Cuenta destino 00-12345-6789 Monto $19.827"
const casos = [
  [
    "MACH avisa de un abono a la corriente del Chile",
    mach,
    titulo,
    recibida,
    "bancochile 123456789 credit 19827 CLP 2026-12-21",
  ],
  [
    "El Chile avisa de una transferencia hacia MACH",
    "serviciodetransferencias@bancochile.cl",
    "Aviso de transferencia de fondos",
    "Nuestro cliente ha efectuado una transferencia de fondos a tu cuenta. Fecha 19/12/2026 Datos de destinatario Banco Banco BCI/MACHBANK Cuenta destino Cuenta Corriente 65-432-10123-45 Monto $18.750",
    "machbank 654321012345 credit 18750 CLP 2026-12-19",
  ],
  [
    "Una orden de Falabella no acredita la plata aunque el asunto diga recibida",
    "notificaciones@cl.bancofalabella.com",
    "Aviso de transferencia de fondos recibida",
    "El 21-12-2026 nuestro cliente ha instruido una transferencia de fondos. Banco de destino Banco de Chile - Edwards Citi Cuenta de destino Cuenta Corriente 00123456789 Monto transferencia $1.201",
    "bancochile 123456789 order 1201 CLP 2026-12-21",
  ],
  [
    "BCI indica un monto sin signo y la orden del pagador ya se ejecutó",
    "transferencias@bci.cl",
    "Notificación de abono",
    "De acuerdo a lo instruido por nuestro cliente con fecha 22/12/2026 se ha realizado una transferencia de fondos hacia la cuenta 123456789 del banco Banco De Chile-Edwards. Monto transferido: 1.891.923 Titular de la cuenta de origen: Persona Banco de origen: BCI Cuenta destinatario: 123456789",
    "bancochile 123456789 credit 1891923 CLP 2026-12-22",
  ],
  [
    "Tapp informa la cuenta de origen antes del destino",
    "no.reply@losandesprepago.cl",
    "Notificación de Transferencia",
    "Persona ha enviado una transferencia de fondos a tu cuenta. Datos de origen: De cuenta: 7777777 Datos de destino: Número de cuenta: 00123456789 Banco destino: Banco de Chile Monto: $12.345 Fecha: 20/12/2026",
    "bancochile 123456789 credit 12345 CLP 2026-12-20",
  ],
  [
    "BICE puede avisar de una orden al Chile",
    "reply@info.bice.cl",
    "Aviso de transferencia",
    "Persona ha instruido realizar una transferencia a su cuenta por: Monto: $ 7318 Tu cuenta: Banco de Chile 123456789 RUT: 11111111-1 17 de noviembre de 2026, 11:17 Operación N° 552233",
    "bancochile 123456789 order 7318 CLP 2026-11-17",
  ],
  [
    "BICE distingue el banco de origen del receptor",
    "reply@info.bice.cl",
    "Recibiste una transferencia",
    "Recibiste una transferencia por: Monto $69.926 Cuenta de origen Banco BICE Cuenta de destino Banco Banco de Chile-Edwards-Citi Tipo de cuenta CUENTA CORRIENTE Número de cuenta 123456789 Número de operación 12345678 2 mar 2026 - 11:17 h",
    "bancochile 123456789 credit 69926 CLP 2026-03-02",
  ],
  [
    "Santander identifica el destino sin número de operación",
    "mensajeria@santander.cl",
    "Comprobante Transferencia de fondos",
    "Con fecha 23/12/2026 nuestro cliente realizó una transferencia a tu cuenta. Monto transferido $ 5.850 Datos de destino Nombre Persona Banco Banco de Chile / Edwards-Citi Nº de cuenta 0-123-45-6789 Comentario",
    "bancochile 123456789 credit 5850 CLP 2026-12-23",
  ],
]
for (const [nombre, remitente, asunto, cuerpo, esperado] of casos)
  test(nombre, () => {
    assert.deepEqual(
      restriccionesDestino(esperado, leer(remitente, asunto, cuerpo)),
      []
    )
  })

test("Un remitente parecido o un asunto de publicidad no autoriza la lectura", () => {
  for (const [from, subject] of [
    [mach + ".ejemplo.test", titulo],
    [mach, "Promoción de transferencia"],
  ])
    assert.deepEqual(
      restriccionesDestino("skip", leer(from, subject, recibida)),
      []
    )
})
test("Una cuenta incompleta, una fecha imposible o dos montos no producen un abono", () => {
  for (const body of [
    recibida.replace("00-12345-6789", "6789"),
    recibida.replace("21/12", "31/02"),
    recibida + " Monto $1.002",
    recibida.replace("19.827", "19.827,55"),
    recibida.replace(
      "Banco destino BANCO DE CHILE-EDWARDS-CREDICHILE",
      "Banco de origen Banco de Chile"
    ),
    recibida + " Cuenta destino 99887766",
    recibida + " Transferencia rechazada",
    recibida.replace("$19.827", "US$19.827"),
  ]) {
    assert.deepEqual(
      restriccionesDestino("sin abono", leer(mach, titulo, body)),
      []
    )
  }
})

test("Una orden recién recibida aún no acredita un abono", () => {
 const cuerpo=recibida.replace("Acabas de recibir una transferencia","Acabas de recibir una orden de transferencia")
 assert.deepEqual(restriccionesDestino("bancochile 123456789 order 19827 CLP 2026-12-21",leer(mach,titulo,cuerpo)),[])
})

test("Un destino incompleto no hereda el origen ni se empareja por prefijo",()=>{
 for(const cuerpo of [
  "Recibiste una transferencia Monto $5000 Fecha 20/12/2026 Datos de origen Número de cuenta 12345678 Banco destino Banco de Chile Cuenta destino ***8888",
  recibida.replace("00-12345-6789","12345678 999"),
  recibida.replace("00-12345-6789","12345678****"),
  recibida.replace("00-12345-6789","12345678ABC"),
 ]) assert.deepEqual(restriccionesDestino("sin abono",leer(mach,titulo,cuerpo)),[])
})

test("Dado un comprobante con destino completo, cuando el pie menciona la app o consejos del banco, entonces conserva el banco y monto del abono", () => {
  for (const [sender, subject, body, expected] of [
    [mach, titulo, "Acabas de recibir una transferencia. Fecha 21/12/2026. Banco destino Banco de Chile-Edwards-Credichile Cuenta destino 123456789 Monto $19.827. Ingresa a tu cuenta desde la app.", "bancochile 123456789 credit 19827 CLP 2026-12-21"],
    ["serviciodetransferencias@bancochile.cl", "Aviso de transferencia de fondos", "Nuestro cliente ha efectuado una transferencia de fondos a tu cuenta. Fecha 19/12/2026 Datos de destinatario Banco Banco BCI/MACHBANK Cuenta destino Cuenta Corriente 65-432-10123-45 Monto $18.750. Consejos del banco para ti.", "machbank 654321012345 credit 18750 CLP 2026-12-19"],
  ]) assert.deepEqual(restriccionesDestino(expected, leer(sender, subject, body)), [])
})

test("Dado dos bancos de destino explícitos que se contradicen, cuando se lee el comprobante, entonces no se da por recibido un abono", () => {
  for (const secondDestination of ["Banco destino Banco BICE", "Banco de destino Banco BCI/MACHBANK", "Banco destino Banco Desconocido"]) {
    assert.deepEqual(restriccionesDestino("sin abono", leer(mach, titulo, `${recibida} ${secondDestination} Cuenta destino 123456789`)), [])
  }
})

test("Una invitación a entrar a la app no identifica el banco y otra cuenta en el mensaje no resuelve un destino ambiguo", () => {
  for (const body of [
    "Acabas de recibir una transferencia. Fecha 21/12/2026. Cuenta destino 123456789 Monto $19.827. Ingresa a tu cuenta MACHBANK.",
    "Acabas de recibir una transferencia. Fecha 21/12/2026. Cuenta destino 123456789 Monto $19.827. Ingresa a tu cuenta: MACHBANK.",
    "Acabas de recibir una transferencia. Fecha 21/12/2026. Monto $19.827. Ingresa a tu cuenta: Banco de Chile 123456789.",
    "Acabas de recibir una transferencia. Fecha 21/12/2026. Cuenta destino 123456789 Monto $19.827. Código 4321 del banco MACHBANK.",
    "Acabas de recibir una transferencia. Fecha 21/12/2026. Banco destino Banco BICE Cuenta destino 123456789 Monto $19.827 a tu cuenta en Banco de Chile 5678901",
  ]) assert.deepEqual(restriccionesDestino("sin abono", leer(mach, titulo, body)), [])
})

test("Separar las cifras de un monto no reduce el abono al primer grupo de pesos", () => {
  for (const amount of ["19. 827", "19.<span>827</span>", "19.827. 000", "19<span>827</span>", "19&nbsp;827", "19 827"]) {
    assert.deepEqual(restriccionesDestino("sin abono", leer(mach, titulo, recibida.replace("19.827", amount))), [])
  }
})

test("Una segunda sección de destino no oculta el banco ni la cuenta indicados antes", () => {
  for (const extra of ["Banco destino Banco BICE", "Cuenta destino 99887766"]) {
    assert.deepEqual(restriccionesDestino("sin abono",
      leer(mach, titulo, recibida.replace("Banco destino", extra + ". Datos de destino: Banco destino"))), [])
  }
})

test("Con el monto y destino completos, una fecha en la línea siguiente o una invitación a la app conservan el abono correcto", () => {
  for (const [body, bank] of [
    ["Banco destino Banco de Chile Cuenta destino 123456789 Monto $19.827<br>21/12/2026", "bancochile"],
    ["Fecha 21/12/2026 Banco destino MACHBANK Cuenta destino 123456789 Monto $19.827. Ingresa a tu cuenta: MACHBANK.", "machbank"],
    ["Fecha 21/12/2026 Cuenta destino:123456789 del banco Banco de Chile. Monto $19.827", "bancochile"],
  ]) {
    assert.deepEqual(restriccionesDestino(bank + " 123456789 credit 19827 CLP 2026-12-21",
      leer(mach,titulo,"Acabas de recibir una transferencia. " + body)), [])
  }
})
