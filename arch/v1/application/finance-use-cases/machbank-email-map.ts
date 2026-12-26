// Parser PURO de notificaciones de correo de MACHBANK → evento financiero de dominio.
// Mismo contrato que el resto de bancos (docs/bank-email-contract.md): fail-closed, sin persistir
// nada del correo, y del correo nunca sale una entrada de dinero.
//
// MACHBANK es SOLO DÉBITO aquí: una cuenta principal CLP con su tarjeta Visa Débito. Ninguna
// plantilla produce crédito, cuotas, cupo internacional ni sobregiro — el único bucket que nace de
// este adapter es `cash`. Una compra en dólares se cobra en pesos: el gasto es el "Monto CLP".
//
// Varias plantillas nombran el origen solo como "tu cuenta principal MACHBANK", sin
// número: van con la referencia `primary_checking`, que se resuelve fuera del parser.
import type { BankEmailMessage } from "../../domain/finance/email-connection.domain.ts"
import type { Money } from "../../domain/finance/money.ts"
import {
  cleanupName,
  parseTransferDestination,
  transferName,
  emailEvent,
  htmlToText,
  labeled,
  normalizeSubject,
  parseClp,
  parseDate,
  type ParsedEmail,
} from "./bank-email-map.ts"

// --- Allowlist ---

// Remitentes actuales y legacy. `contacto@` manda también marketing: el fail-closed no está en el
// remitente sino en exigir asunto de la allowlist MÁS confirmación en el cuerpo.
// `noreply@somosmach.com` (dominio anterior de MACH) trae los giros en cajero y también abonos, que
// se descartan con su motivo propio. El legacy `contacto@mail.`
// también envía compras Visa Débito con asunto "Tu compra con MACH".
export const MACHBANK_SENDERS = [
  "no-reply@mail.machbank.cl",
  "contacto@mail.machbank.cl",
  "noreply@somosmach.com",
  "contacto@mail.somosmach.com",
]

const SUBJECT_TRANSFERENCIA_PREFIX = "realizaste una transferencia a "
// El asunto real termina con un emoji ("Tu compra con MACHBANK 📲"): se compara por prefijo para
// que cambiarlo o quitarlo no rompa el adapter.
const SUBJECT_COMPRA_PREFIX = "tu compra con machbank"
const SUBJECT_PAGO_PREFIX = "le pagaste a "
const SUBJECT_BIP_PREFIX = "recarga bip!qr con mach"
const SUBJECT_GIRO = "realizaste un giro con tarjeta"
// Plata que entra: se reconoce para descartarla. Ver la regla universal del contrato.
const SUBJECT_ABONO_PREFIX = "recibiste una transferencia de "

// --- Extracción de estas plantillas ---

// Dígitos de un identificador ("**154107477946**" → "154107477946"). Null si no hay suficientes:
// sin identidad estable se cae al fallback de correo, que también es válido.
function idDigits(raw: string | null, min: number): string | null {
  const digits = raw?.replace(/\D/g, "") ?? ""
  return digits.length >= min ? digits : null
}

// "Código de transacción MACH" es un UUID. Null si no viene completo: se cae al fallback de correo.
function transactionCode(text: string): string | null {
  const raw = labeled(text, "c[oó]digo de transacci[oó]n (?:machbank|mach)")
  return raw?.match(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i)?.[0].toLowerCase() ?? null
}

// Nombre que sigue al prefijo del asunto, que es más estable que la maqueta del cuerpo.
function nameAfterPrefix(subject: string, prefixLength: number): string | null {
  return transferName(subject.trim().slice(prefixLength))
}

// --- Parser principal ---

export function parseMachbankEmail(msg: BankEmailMessage): ParsedEmail {
  if (!MACHBANK_SENDERS.includes(msg.from.trim().toLowerCase()))
    return { ok: false, reason: "remitente_desconocido" }

  const subject = normalizeSubject(msg.subject)
  const text = htmlToText(msg.htmlBody)
  const date = parseDate(text, msg.receivedAt)
  // Cargo de la cuenta principal en una plantilla que no numera cuenta ni tarjeta.
  const mainAccountCharge = (amount: Money, description: string, txnId: string | null) =>
    emailEvent({
      date,
      txnId,
      tefId: null,
      kind: "expense",
      source: "cargo_cuenta",
      amount,
      description,
      instrument: { kind: "primary_checking" },
      paymentTarget: null,
      msg,
    })

  // Transferencia enviada a un tercero desde la cuenta principal.
  if (subject.startsWith(SUBJECT_TRANSFERENCIA_PREFIX)) {
    // El aviso de la transferencia RECIBIDA usa la misma maqueta: lo que las separa es el verbo
    // ("Acabas de hacer" vs "Acabas de recibir") y el origen declarado. Sin las dos confirmaciones
    // no se procesa: el instrumento que se emite sale de esa frase, no de un número.
    if (
      !/acabas de hacer una transferencia/i.test(text) ||
      !/cuenta principal/i.test(text)
    )
      return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(labeled(text, "monto") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    const destinatario = nameAfterPrefix(
      msg.subject,
      SUBJECT_TRANSFERENCIA_PREFIX.length
    )
    return emailEvent({
      date,
      txnId: idDigits(labeled(text, "c[oó]digo de confirmaci[oó]n"), 6),
      tefId: null,
      kind: "expense",
      source: "transferencia",
      destination: parseTransferDestination(text.slice(0, 4000)),
      amount,
      // La descripción solo lleva el nombre. El destino se resuelve aparte.
      description: destinatario
        ? `Transferencia a ${destinatario}`
        : "Transferencia a terceros",
      instrument: { kind: "primary_checking" },
      paymentTarget: null,
      msg,
    })
  }

  // Compra con la tarjeta Visa Débito: cargo en la cuenta corriente de esa tarjeta.
  if (
    subject.startsWith(SUBJECT_COMPRA_PREFIX) ||
    /^tu compra con mach(?:\s|$)/.test(subject)
  ) {
    // Compra pagada desde la app: informa "Total" y ningún dato de tarjeta. Sale de la cuenta
    // principal. Si menciona una tarjeta, manda la plantilla con los últimos 4.
    if (
      /detalle de tu compra\s+realizada con mach/i.test(text) &&
      !/\bvisa\b|[uú]ltimos 4/i.test(text)
    ) {
      const amount = parseClp(labeled(text, "\\btotal") ?? "")
      if (!amount) return { ok: false, reason: "sin_monto" }
      return mainAccountCharge(
        amount,
        // Con el valor vacío, `labeled` devuelve la etiqueta siguiente.
        cleanupName((labeled(text, "\\bcomercio") ?? "").replace(/^mensaje$/i, "")) ?? "Compra con MACH",
        transactionCode(text)
      )
    }
    if (!/visa\s+d[eé]bito/i.test(text))
      return { ok: false, reason: "plantilla_desconocida" }
    // "Monto CLP" es lo cobrado. La plantilla trae antes "Monto (moneda original) $ 1 USD" y al pie
    // "un cargo de $500 a $1.500 para validar tu tarjeta": el primer "$" del texto NO es el monto.
    const amount = parseClp(labeled(text, "monto clp") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    const last4 = idDigits(
      labeled(text, "[uú]ltimos 4 d[ií]gitos de la tarjeta"),
      4
    )
    if (!last4) return { ok: false, reason: "sin_instrumento" }
    const comercio = cleanupName(labeled(text, "comercio") ?? "")
    return emailEvent({
      date,
      txnId: idDigits(labeled(text, "identificador visa"), 6),
      tefId: null,
      kind: "expense",
      source: "cargo_cuenta",
      amount,
      description: comercio ?? "Compra con tarjeta de débito",
      // La tarjeta de débito pertenece a la cuenta corriente: se refiere la cuenta por esos
      // últimos 4, nunca una tarjeta de crédito.
      instrument: { kind: "checking", ref: last4.slice(-4) },
      paymentTarget: null,
      msg,
    })
  }

  // Pago directo a una persona desde la cuenta principal.
  if (subject.startsWith(SUBJECT_PAGO_PREFIX)) {
    // La plantilla es "Le pagaste <monto> a <destinatario>": se exige entera, no basta con que el
    // cuerpo empiece con "Le pagaste". El destinatario sale del asunto; el cuerpo lo confirma.
    const linea = text.match(/le pagaste\s+([^\n]+?)\s+a\s+\S/i)
    if (!linea) return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(linea[1])
    if (!amount) return { ok: false, reason: "sin_monto" }
    const destinatario = nameAfterPrefix(
      msg.subject,
      SUBJECT_PAGO_PREFIX.length
    )
    return emailEvent({
      // Esta plantilla no trae fecha ni identificador propios: fecha de recepción e identidad de
      // correo (Message-ID → id de Graph), el fallback que ya usa el contrato.
      date,
      txnId: null,
      tefId: null,
      kind: "expense",
      source: "transferencia",
      amount,
      description: destinatario ? `Pago a ${destinatario}` : "Pago a terceros",
      instrument: { kind: "primary_checking" },
      paymentTarget: null,
      msg,
    })
  }

  // Recarga de la tarjeta de transporte: la plata sale de MACH hacia la bip!.
  if (subject.startsWith(SUBJECT_BIP_PREFIX)) {
    if (!/detalle de tu recarga\s+realizada con mach/i.test(text))
      return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(labeled(text, "\\bmonto") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    return mainAccountCharge(amount, "Recarga bip!QR", transactionCode(text))
  }

  // Giro en cajero. Su "Código de retiro" no se guarda: la identidad es la del correo.
  if (subject.startsWith(SUBJECT_GIRO)) {
    if (
      !/acabas de realizar un giro con tarjeta/i.test(text) ||
      !/cargo a tu cuenta principal/i.test(text)
    )
      return { ok: false, reason: "plantilla_desconocida" }
    const amount = parseClp(labeled(text, "\\bmonto") ?? "")
    if (!amount) return { ok: false, reason: "sin_monto" }
    return mainAccountCharge(amount, "Giro en cajero", null)
  }

  if (subject.startsWith(SUBJECT_ABONO_PREFIX))
    return { ok: false, reason: "abono_ignorado" }
  // Todo lo demás de estos remitentes —promociones incluidas— no crea movimiento.
  return { ok: false, reason: "asunto_desconocido" }
}
