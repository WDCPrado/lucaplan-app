import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { parseBancoChileEmail } from "../../../application/finance-use-cases/bancochile-email-map.ts"
import { parseBiceEmail } from "../../../application/finance-use-cases/bice-email-map.ts"
import { parseMachbankEmail } from "../../../application/finance-use-cases/machbank-email-map.ts"
import type { BankEmailMessage } from "../../../domain/finance/email-connection.domain.ts"

const banco = "enviodigital@bancochile.cl"
const asunto = "Compra con Tarjeta de Crédito"
const fecha = new Date("2026-07-14T12:00:00.123Z")
const compra = "<p>Compra por $ 12.345 en CAFÉ con tu tarjeta terminada en 1234 el 14/07/2026.</p>"
const aviso = {
  id: "abc123",
  internetMessageId: "<compra@example.test>",
  from: banco,
  subject: asunto,
  receivedAt: fecha,
  htmlBody: compra,
}

function restriccionesAviso(esperado: BankEmailMessage | null, real: BankEmailMessage | null) {
  if (!esperado) return real === null ? [] : ["Se aceptó un aviso sin remitente único o cuerpo propio"]
  if (!real) return ["Falta el aviso"]
  const fallas = []
  if (esperado.from !== real.from) fallas.push("Cambió el remitente")
  if (esperado.htmlBody !== real.htmlBody) fallas.push("Se eligió otro cuerpo")
  if (esperado.subject !== real.subject) fallas.push("Cambió el asunto")
  if (esperado.id !== real.id || esperado.internetMessageId !== real.internetMessageId)
    fallas.push("Cambió la identidad")
  if (!isDeepStrictEqual(esperado.receivedAt, real.receivedAt)) fallas.push("Cambió la recepción")
  return fallas
}

test("Modelo · solo se importa el aviso original de un remitente inequívoco", () => {
  if (!isDeepStrictEqual(restriccionesAviso(aviso, { ...aviso }), []))
    throw new Error("El aviso completo es válido")
  if (!isDeepStrictEqual(restriccionesAviso(aviso, { ...aviso, htmlBody: "adjunto" }), ["Se eligió otro cuerpo"]))
    throw new Error("El adjunto no puede sustituir el cuerpo")
  if (!isDeepStrictEqual(restriccionesAviso(null, aviso), ["Se aceptó un aviso sin remitente único o cuerpo propio"]))
    throw new Error("Un aviso ambiguo se omite")
})

function parte(mimeType: string, texto: string) {
  return { mimeType, body: { data: Buffer.from(texto).toString("base64url") } }
}

function correo(remitentes: string[], subject = asunto) {
  return {
    id: aviso.id,
    internalDate: String(fecha.getTime()),
    payload: {
      headers: [
        ...remitentes.map((value) => ({ name: "fRoM", value })),
        { name: "subject", value: subject },
        { name: "Date", value: "Tue, 1 Jan 2019 10:00:00 GMT" },
      ],
      ...parte("text/html", compra),
    },
  }
}

const adjuntos = [
  { ...parte("text/html", "archivo"), filename: "cartola.html" },
  { ...parte("text/html", "comprobante"), headers: [{ name: "Content-Disposition", value: "attachment" }] },
  { mimeType: "message/rfc822", parts: [parte("text/html", "otro correo")] },
]

test("Banco de Chile reconoce la compra en el HTML anidado y conserva su identidad y hora de recepción", async () => {
  const { gmailMessage } = await import("./gmail-message.ts")
  const raw = correo(["Banco de Chile <ENVIODIGITAL@BANCOCHILE.CL>"])
  const mensaje = gmailMessage({
    ...raw,
    payload: {
      headers: [...raw.payload.headers, { name: "Message-ID", value: "<compra@example.test>" }],
      mimeType: "multipart/mixed",
      parts: [
        ...adjuntos,
        {
          mimeType: "multipart/alternative",
          parts: [
            parte("text/plain", "Resumen sin detalle"),
            { mimeType: "multipart/related", parts: [parte("text/html", compra)] },
          ],
        },
      ],
    },
  })
  assert.deepEqual(restriccionesAviso(aviso, mensaje), [])
  assert.ok(mensaje)
  const resultado = parseBancoChileEmail(mensaje)
  assert.ok(resultado.ok)
  assert.equal(resultado.event.amount.toString(), "12345 CLP")
  assert.equal(resultado.event.externalId, "email:mid:<compra@example.test>")
})

test("El pago de MACHBANK en texto simple sin Message-ID conserva el identificador de Gmail", async () => {
  const { gmailMessage } = await import("./gmail-message.ts")
  const raw = correo(["contacto@mail.machbank.cl"], "Le pagaste a ANA PEREZ")
  const mensaje = gmailMessage({
    ...raw,
    payload: { ...raw.payload, ...parte("text/plain", "Le pagaste $15.750 a ANA PEREZ") },
  })
  assert.ok(mensaje)
  assert.equal(mensaje.internetMessageId, null)
  assert.equal(mensaje.id, "abc123")
  const resultado = parseMachbankEmail(mensaje)
  assert.ok(resultado.ok)
  assert.equal(resultado.event.amount.toString(), "15750 CLP")
})

test("BICE reconoce el monto y la cuenta del pago al comercio en la tabla del correo", async () => {
  const { gmailMessage } = await import("./gmail-message.ts")
  const raw = correo(["reply@info.bice.cl"], "Enviamos tu pago a Servipag")
  const html = `<table>
    <tr><td>Monto</td><td>$252.474</td></tr>
    <tr><td>Cuenta de origen</td><td>Cuenta corriente</td></tr>
    <tr><td>Número de cuenta</td><td>12-34567-8</td></tr>
    </table>`
  const mensaje = gmailMessage({ ...raw, payload: { ...raw.payload, ...parte("text/html", html) } })
  assert.ok(mensaje)
  assert.equal(mensaje.from, "reply@info.bice.cl")
  const resultado = parseBiceEmail(mensaje)
  assert.ok(resultado.ok)
  assert.equal(resultado.event.amount.toString(), "252474 CLP")
  assert.deepEqual(resultado.event.instrument, { kind: "checking", ref: "12345678" })
})

test("Sin remitente o con dos direcciones no se atribuye el aviso al banco", async () => {
  const { gmailMessage } = await import("./gmail-message.ts")
  for (const remitentes of [
    [],
    [""],
    [banco, "otra@example.test"],
    [`Banco <${banco}>, Otra <otra@example.test>`],
    [`otra@example.test, ${banco}`],
  ]) {
    assert.deepEqual(restriccionesAviso(null, gmailMessage(correo(remitentes))), [], JSON.stringify(remitentes))
  }
})

test("Ni la vista previa ni los adjuntos ni un correo reenviado sustituyen un cuerpo ausente", async () => {
  const { gmailMessage } = await import("./gmail-message.ts")
  const raw = correo([banco])
  for (const parts of [[], [parte("text/plain", "")], ...adjuntos.map((parte) => [parte])]) {
    const sinCuerpo = {
      ...raw,
      snippet: compra,
      payload: { headers: raw.payload.headers, mimeType: "multipart/mixed", parts },
    }
    const mensaje = gmailMessage(sinCuerpo)
    assert.deepEqual(restriccionesAviso(null, mensaje), [], JSON.stringify(parts))
  }
})

test("Los acentos se leen bien aunque el banco declare otra codificación que la que entrega Gmail", async () => {
  const { gmailMessage } = await import("./gmail-message.ts")
  const raw = correo([banco])
  const headers = [...raw.payload.headers, { name: "Content-Type", value: "text/html; charset=iso-8859-1" }]
  for (const codificacion of ["utf8", "latin1"] as const) {
    const body = { data: Buffer.from(compra, codificacion).toString("base64url") }
    const mensaje = gmailMessage({ ...raw, payload: { ...raw.payload, headers, body } })
    assert.deepEqual(restriccionesAviso({ ...aviso, internetMessageId: null }, mensaje), [], codificacion)
  }
})
