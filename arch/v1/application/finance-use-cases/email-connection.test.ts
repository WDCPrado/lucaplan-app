import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { Money } from "../../domain/finance/money.ts"
import type {
  BankEmailMessage,
  EmailBankLink,
  EmailBankLinkWithMailbox,
  EmailMailbox,
} from "../../domain/finance/email-connection.domain.ts"
import {
  EmailDeltaExpiredError,
} from "../../domain/finance/email-connection.domain.ts"
import { parseBancoChileEmail } from "./bancochile-email-map.ts"
import { parseMachbankEmail } from "./machbank-email-map.ts"
import { detectCandidates } from "./bancochile-email-candidates.ts"
import { BANCOCHILE } from "./bank-email-registry.ts"
import {
  applyCreditPurchase,
  applyDebitToCash,
  applyInternalCredit,
  applyInternalPayment,
} from "./email-projection.ts"
import {
  applyEventToProjection,
  applyEventToStoredBuckets,
  confirmEmailSetup,
  syncWebhookMessages,
  pollEmailScan,
  directionOf,
  disconnectBankById,
  resolveEventTarget,
  scanEmailCandidates,
  syncMailbox,
  syncUserMailboxes,
  type EmailConfirmPersistInput,
  type EmailBucketDef,
  type EmailConnectionDeps,
  type EmailSetupStore,
  type EmailStoredBucket,
  type ScanCache,
} from "./email-connection-use-cases.ts"

const message = (over: Partial<BankEmailMessage> = {}): BankEmailMessage => ({
  id: "graph-1",
  internetMessageId: "<sanitized-1@example.test>",
  from: "enviodigital@bancochile.cl",
  subject: "Compra con Tarjeta de Crédito",
  receivedAt: new Date("2026-07-14T12:00:00Z"),
  htmlBody:
    "Compra por $ 12.345 en COMERCIO PRUEBA con tu tarjeta terminada en 1234 el 14/07/2026.",
  ...over,
})

// --- Fakes del buzón y su vínculo con un banco ---

// El proveedor real pregunta a Graph por la fecha del último correo de esos remitentes; el fake la
// deriva de los mismos mensajes que entrega, para que la ventana del escaneo salga de los datos del
// test en vez de fijarse a mano.
const lastDateFrom =
  (messages: BankEmailMessage[]) =>
  async (_id: string, senders: string[], since: Date, until: Date) => {
    const times = messages
      .filter((m) => senders.includes(m.from.trim().toLowerCase()))
      .map((m) => m.receivedAt.getTime())
      .filter((t) => t >= since.getTime() && t <= until.getTime())
    return times.length ? new Date(Math.max(...times)) : null
  }

const mailbox = (over: Partial<EmailMailbox> = {}): EmailMailbox => ({
  id: "mbx-1",
  userId: "user-1",
  emailProvider: "outlook",
  emailAddress: "sanitized@example.test",
  status: "active",
  createdAt: new Date("2026-07-01T00:00:00Z"),
  deltaLink: null,
  subscriptionId: null,
  subscriptionExpiresAt: null,
  lastSyncedAt: null,
  lastError: null,
  discardedCount: 0,
  ...over,
})

const link = (
  over: Partial<EmailBankLinkWithMailbox> = {}
): EmailBankLinkWithMailbox => ({
  id: "link-1",
  mailboxId: "mbx-1",
  userId: "user-1",
  bankProvider: "bancochile",
  label: null,
  bankId: null,
  status: "pending_setup",
  createdAt: new Date("2026-07-14T12:00:00Z"),
  skippedCount: 0,
  lastBalanceReconciledAt: null,
  mailbox: mailbox(),
  ...over,
})

// Repos en memoria: devuelven siempre los mismos vínculos y aceptan las escrituras sin guardarlas
// (los tests observan el efecto en el store y en los mensajes, no en estas filas).
const repos = (links: EmailBankLinkWithMailbox[]) => ({
  mailboxes: {
    listByUser: async () => links.map((l) => l.mailbox),
    findById: async (id: string) =>
      links.find((l) => l.mailboxId === id)?.mailbox ?? null,
    findByAddress: async () => links[0]?.mailbox ?? null,
    findBySubscriptionId: async () => null,
    listForSubscriptionRenewal: async () => [],
    updateIfState: async () => true,
    create: async () => links[0].mailbox,
    update: async () => links[0].mailbox,
    delete: async () => {},
  },
  links: {
    listByUser: async () => links,
    listByMailbox: async (mailboxId: string): Promise<EmailBankLink[]> =>
      links.filter((l) => l.mailboxId === mailboxId),
    findById: async (id: string) => links.find((l) => l.id === id) ?? null,
    create: async () => links[0],
    update: async () => links[0],
    delete: async () => {},
  },
})

const methodsFake = {
  activeMethod: async () => "email" as const,
  claim: async () => {},
  release: async () => {},
}


test("parser fail-closed extrae gastos CLP/USD y excluye remitentes/asuntos no permitidos", () => {
  const clp = parseBancoChileEmail(message())
  assert.equal(clp.ok, true)
  if (clp.ok) {
    assert.equal(clp.event.amount.toMajor(), 12345)
    assert.equal(clp.event.amount.currency, "CLP")
    assert.deepEqual(clp.event.instrument, {
      kind: "credit_card",
      last4: "1234",
    })
  }

  const usd = parseBancoChileEmail(
    message({
      id: "graph-2",
      htmlBody:
        "Compra por US$ 19,90 en COMERCIO PRUEBA con tu tarjeta **** 1234.",
    })
  )
  assert.equal(usd.ok, true)
  if (usd.ok) assert.equal(usd.event.amount.toDecimalString(), "19.90")

  assert.deepEqual(
    parseBancoChileEmail(message({ from: "alertas@example.test" })),
    {
      ok: false,
      reason: "remitente_desconocido",
    }
  )
  assert.deepEqual(
    parseBancoChileEmail(message({ subject: "Cartola mensual" })),
    {
      ok: false,
      reason: "asunto_desconocido",
    }
  )
})

// Fixture sanitizado con la estructura de la plantilla real de "Cargo en Cuenta":
// "compra por <monto> con cargo a Cuenta <cuenta> en <comercio> el <fecha>".
const CARGO_CUENTA_HTML = `
<table><tr><td>
  <p>Estimado cliente:</p>
  <p>Te informamos que se ha realizado una compra por $ 25.990 con cargo a
  Cuenta ***8900 en COMERCIO EJEMPLO SPA el 14/07/2026 a las 18:32 hrs.</p>
</td></tr></table>`

test("cargo en cuenta usa el comercio de la plantilla real como descripción, no el asunto", () => {
  const parsed = parseBancoChileEmail(
    message({ subject: "Cargo en Cuenta", htmlBody: CARGO_CUENTA_HTML })
  )
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.event.description, "COMERCIO EJEMPLO SPA")
  assert.equal(parsed.event.amount.toMajor(), 25990)
  assert.equal(parsed.event.amount.currency, "CLP")
  assert.deepEqual(parsed.event.instrument, { kind: "checking", ref: "8900" })
  assert.equal(parsed.event.date.toISOString().slice(0, 10), "2026-07-14")
})

// Fixture sanitizado con la estructura de la plantilla real de "Compra con Tarjeta de Crédito":
// "compra por <monto> con Tarjeta de Crédito ****<last4> en <comercio> el <fecha> <hora>".
const COMPRA_TARJETA_HTML = `
<table><tr><td>
  <p>NOMBRE CLIENTE PRUEBA:</p>
  <p>Te informamos que se ha realizado una compra por $1.890 con Tarjeta de
  Crédito ****2120 en COMERCIO PRUEBA el 14/07/2026 19:32.
  Revisa Saldos y Movimientos en App Mi Banco o Banco en Línea.</p>
</td></tr></table>`

test("compra con tarjeta usa el comercio de la plantilla real como descripción, no el asunto", () => {
  const parsed = parseBancoChileEmail(
    message({ htmlBody: COMPRA_TARJETA_HTML })
  )
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.event.description, "COMERCIO PRUEBA")
  assert.equal(parsed.event.amount.toMajor(), 1890)
  assert.equal(parsed.event.amount.currency, "CLP")
  assert.deepEqual(parsed.event.instrument, {
    kind: "credit_card",
    last4: "2120",
  })
})

test("parser extrae TEF, descarta abonos y trata pagos como eventos internos", () => {
  const transfer = parseBancoChileEmail(
    message({
      from: "serviciodetransferencias@bancochile.cl",
      subject: "Transferencia a Terceros",
      htmlBody:
        "Transferencia a DESTINATARIO PRUEBA por $ 5.000. Cuenta N° 001-2345. N° de operación 987654.",
    })
  )
  assert.equal(transfer.ok, true)
  if (transfer.ok) {
    assert.equal(transfer.event.externalId, "email:tef:987654")
    assert.equal(transfer.event.kind, "expense")
  }

  // Un abono se reconoce para DESCARTARLO: la plata que entra se declara en Ingresos.
  const credit = parseBancoChileEmail(
    message({
      from: "serviciodetransferencias@bancochile.cl",
      subject: "Aviso de transferencia de fondos",
      htmlBody:
        "Abono por $ 9.000 en cuenta terminada en 2345. N° de operación 876543.",
    })
  )
  assert.deepEqual(credit, { ok: false, reason: "abono_ignorado" })

  const payment = parseBancoChileEmail(
    message({
      subject: "Pago Tarjeta de Crédito",
      htmlBody: "Pago por $ 4.000 a tarjeta terminada en 1234.",
    })
  )
  assert.equal(payment.ok, true)
  if (payment.ok) {
    assert.equal(payment.event.kind, "internal_payment")
    assert.equal(payment.event.paymentTarget, "credit_national")
  }
})

// Fixture SANITIZADA (datos ficticios) con la estructura real de "Comprobante Pago Credito
// Consumo": varias cifras ($ interés, penal, cobranza) antes del monto pagado, y dos fechas.
const PAGO_CONSUMO_HTML = `
<table><tr><td>
  <p>Estimado(a) NOMBRE CLIENTE PRUEBA</p>
  <p>Te informamos que has realizado un Pago de Cuota de tu Cr&eacute;dito de Consumo
  N&deg; 999900001111222233, el d&iacute;a 03/07/2026.</p>
  <p>Datos de Origen</p>
  <table><tr><td>Cuenta de Cargo</td><td>Cuenta Corriente</td></tr>
  <tr><td>N&deg; de Cuenta</td><td>00-999-11111-00</td></tr></table>
  <p>Datos de Destino</p>
  <table><tr><td>N&deg; de Cr&eacute;dito</td><td>999900001111222233</td></tr>
  <tr><td>Fecha de Vencimiento</td><td>06/07/2026</td></tr>
  <tr><td>N&deg; Cuota</td><td>3</td></tr>
  <tr><td>Inter&eacute;s</td><td>$136.097</td></tr>
  <tr><td>Inter&eacute;s Penal</td><td>$0</td></tr>
  <tr><td>Inter&eacute;s Cobranza</td><td>$0</td></tr></table>
  <p>Datos de la Transacci&oacute;n</p>
  <table><tr><td>Fecha</td><td>03/07/2026</td></tr>
  <tr><td>Hora</td><td>21:14 horas</td></tr>
  <tr><td>Monto Pagado</td><td>$265.708</td></tr></table>
</td></tr></table>`

const pagoConsumo = (over: Partial<BankEmailMessage> = {}) =>
  message({
    from: "serviciodetransferencias@bancochile.cl",
    subject: "Comprobante Pago Credito Consumo",
    htmlBody: PAGO_CONSUMO_HTML,
    ...over,
  })

test("pago de crédito de consumo es gasto categorizable, con el monto pagado y la cuenta de origen", () => {
  const parsed = parseBancoChileEmail(pagoConsumo())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  // Gasto real: el consumo financiado por el crédito nunca entró a la app, y la cuota trae
  // intereses. Va a presupuesto y al categorizador de IA (a diferencia del pago de tarjeta).
  assert.equal(parsed.event.kind, "expense")
  assert.equal(parsed.event.source, "pago_credito_consumo")
  assert.equal(parsed.event.paymentTarget, null) // nunca tarjeta ni sobregiro
  assert.equal(parsed.event.amount.toMajor(), 265708) // no el interés ($136.097)
  assert.equal(parsed.event.date.toISOString().slice(0, 10), "2026-07-03") // no el vencimiento
  assert.deepEqual(parsed.event.instrument, {
    kind: "checking",
    ref: "009991111100",
  })
  assert.equal(parsed.event.description, "Pago cuota 3 de crédito de consumo")
  // Sin ID de operación: identidad idempotente por Message-ID, y sin el N° de crédito.
  assert.equal(parsed.event.externalId, "email:mid:<sanitized-1@example.test>")
  assert.ok(!parsed.event.description.includes("9999"))
})

test("pago de crédito de consumo se omite fail-closed sin monto o con asunto parecido", () => {
  assert.deepEqual(
    parseBancoChileEmail(
      pagoConsumo({ subject: "Comprobante Pago Credito Consumo Vigente" })
    ),
    { ok: false, reason: "asunto_desconocido" }
  )
  assert.deepEqual(
    parseBancoChileEmail(
      pagoConsumo({
        htmlBody: PAGO_CONSUMO_HTML.replace("Monto Pagado", "Monto"),
      })
    ),
    { ok: false, reason: "sin_monto" }
  )
  assert.deepEqual(
    parseBancoChileEmail(
      pagoConsumo({
        htmlBody: PAGO_CONSUMO_HTML.replace(/Cuenta/g, "Producto"),
      })
    ),
    { ok: false, reason: "sin_instrumento" }
  )
})

test("pago de crédito de consumo baja la caja de la cuenta de origen", () => {
  const parsed = parseBancoChileEmail(pagoConsumo())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  const accounts = [
    {
      id: "acc-1",
      accountType: "checking",
      currency: "CLP" as const,
      externalRef: "009991111100",
      cardLast4: "1100",
    },
  ]
  const buckets: EmailStoredBucket[] = [
    {
      id: "b-cash",
      accountId: "acc-1",
      kind: "cash",
      currency: "CLP",
      limitAmount: Money.zero("CLP"),
      used: Money.zero("CLP"),
      available: Money.fromMinor(500000, "CLP"),
    },
  ]
  assert.deepEqual(resolveEventTarget(parsed.event, accounts, buckets), {
    accountId: "acc-1",
    bucketId: "b-cash",
  })
  const res = applyDebitToCash(buckets[0], null, parsed.event.amount)
  assert.equal(res.cash.available.toMajor(), 234292)
})

// Fixture SANITIZADA (datos ficticios) del comprobante de pago de tarjeta NACIONAL. El asunto real
// es "Pago de Tarjeta de Crédito Nacional"; el cuerpo se titula "Comprobante pago...". El primer
// monto es "Utilizado" (deuda previa), el pago es "Monto".
const PAGO_TARJETA_NAC_HTML = `
<table><tr><td>
  <p>Comprobante pago Tarjeta de Crédito Nacional</p>
  <p>Estimado(a): NOMBRE CLIENTE PRUEBA</p>
  <p>Te informamos que se ha efectuado el pago de la tarjeta de crédito
  nacional en forma exitosa con el siguiente detalle:</p>
  <p>Origen</p>
  <table><tr><td>Tipo de cuenta</td><td>Cuenta Corriente</td></tr>
  <tr><td>N&deg; de cuenta</td><td>00-999-11111-00</td></tr></table>
  <p>Destino</p>
  <table><tr><td>Tipo de tarjeta</td><td>Tarjeta de Crédito</td></tr>
  <tr><td>N&deg; de tarjeta</td><td>************2120</td></tr>
  <tr><td>Utilizado</td><td>$540.835</td></tr>
  <tr><td>Monto</td><td>$652.580</td></tr></table>
  <p>Fecha y Hora</p><p>28/06/2026 16:33</p>
  <p>Transacci&oacute;n</p><p>BCAMOVIL012026062800111122223</p>
</td></tr></table>`

// Fixture SANITIZADA del comprobante INTERNACIONAL: deuda en USD ("Monto pagado"), cargo a la
// cuenta corriente en CLP ("Monto"), con "Utilizado" en USD y "Tipo de cambio" como ruido.
const PAGO_TARJETA_INT_HTML = `
<table><tr><td>
  <p>Comprobante pago Tarjeta de Crédito Internacional</p>
  <p>Estimado(a): NOMBRE CLIENTE PRUEBA</p>
  <p>Te informamos que se ha efectuado el pago de la tarjeta de crédito
  internacional en forma exitosa con el siguiente detalle:</p>
  <p>Origen</p>
  <table><tr><td>Tipo de cuenta</td><td>Cuenta Corriente</td></tr>
  <tr><td>N&ordm; de cuenta</td><td>00-999-11111-00</td></tr></table>
  <p>Destino</p>
  <table><tr><td>Tipo de tarjeta</td><td>Tarjeta de Crédito</td></tr>
  <tr><td>N&ordm; de tarjeta</td><td>************2120</td></tr>
  <tr><td>Utilizado</td><td>USD$12,00</td></tr></table>
  <p>Detalle</p>
  <table><tr><td>Monto pagado</td><td>USD$142,05</td></tr>
  <tr><td>Tipo de cambio</td><td>$947</td></tr>
  <tr><td>Monto</td><td>$134.571</td></tr></table>
  <p>Transacci&oacute;n</p><p>INTERNET_P2026062800222233</p>
</td></tr></table>`

const TEF = "serviciodetransferencias@bancochile.cl"
const pagoTarjetaNac = (over: Partial<BankEmailMessage> = {}) =>
  message({
    id: "graph-tn",
    from: TEF,
    subject: "Pago de Tarjeta de Crédito Nacional",
    htmlBody: PAGO_TARJETA_NAC_HTML,
    ...over,
  })
const pagoTarjetaInt = (over: Partial<BankEmailMessage> = {}) =>
  message({
    id: "graph-ti",
    from: TEF,
    subject: "Pago de Tarjeta de Crédito Internacional",
    htmlBody: PAGO_TARJETA_INT_HTML,
    ...over,
  })

test("pago de tarjeta nacional: interno, toma Monto (no Utilizado), con pata de caja", () => {
  const parsed = parseBancoChileEmail(pagoTarjetaNac())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.event.kind, "internal_payment")
  assert.equal(parsed.event.source, "pago_tarjeta")
  assert.equal(parsed.event.paymentTarget, "credit_national")
  assert.deepEqual(parsed.event.instrument, {
    kind: "credit_card",
    last4: "2120",
  })
  assert.equal(parsed.event.amount.toMajor(), 652580) // no 540835 (Utilizado)
  assert.equal(parsed.event.amount.currency, "CLP")
  assert.equal(parsed.event.cashLeg?.ref, "009991111100")
  assert.equal(parsed.event.cashLeg?.amount.toMajor(), 652580)
  assert.equal(parsed.event.cashLeg?.amount.currency, "CLP")
  assert.equal(parsed.event.description, "Pago Tarjeta de Crédito ••••2120")
  // Identidad por el campo Transacción (sufijo por pata lo agrega el use-case).
  assert.equal(
    parsed.event.externalId,
    "email:txn:BCAMOVIL012026062800111122223"
  )
})

test("pago de tarjeta internacional: deuda USD (Monto pagado), caja CLP (Monto)", () => {
  const parsed = parseBancoChileEmail(pagoTarjetaInt())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.event.paymentTarget, "credit_international")
  assert.equal(parsed.event.amount.currency, "USD")
  assert.equal(parsed.event.amount.toDecimalString(), "142.05") // no 12,00
  assert.equal(parsed.event.cashLeg?.amount.currency, "CLP")
  assert.equal(parsed.event.cashLeg?.amount.toMajor(), 134571)
  assert.equal(parsed.event.externalId, "email:txn:INTERNET_P2026062800222233")
})

test("pago de tarjeta: baja la caja de origen y el Utilizado de la tarjeta (libera cupo)", () => {
  const parsed = parseBancoChileEmail(pagoTarjetaNac())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  const accounts = [
    {
      id: "cta",
      accountType: "checking",
      currency: "CLP" as const,
      externalRef: "009991111100",
      cardLast4: "1100",
    },
    {
      id: "tj",
      accountType: "credit_card",
      currency: "CLP" as const,
      externalRef: "2120",
      cardLast4: "2120",
    },
  ]
  const cashBucket: EmailStoredBucket = {
    id: "b-cash",
    accountId: "cta",
    kind: "cash",
    currency: "CLP",
    limitAmount: Money.zero("CLP"),
    used: Money.zero("CLP"),
    available: Money.fromMinor(1_000_000, "CLP"),
  }
  const natBucket: EmailStoredBucket = {
    id: "b-nat",
    accountId: "tj",
    kind: "credit_national",
    currency: "CLP",
    limitAmount: Money.fromMinor(2_000_000, "CLP"),
    used: Money.fromMinor(800_000, "CLP"),
    available: Money.fromMinor(1_200_000, "CLP"),
  }
  // La pata de deuda resuelve la tarjeta y su bucket nacional.
  assert.deepEqual(
    resolveEventTarget(parsed.event, accounts, [cashBucket, natBucket]),
    { accountId: "tj", bucketId: "b-nat" }
  )
  // Proyección: la deuda baja (libera cupo) y la caja baja por el mismo monto.
  const debt = applyInternalPayment(natBucket, parsed.event.amount)
  assert.equal(debt.used.toMajor(), 147420) // 800.000 − 652.580
  const cash = applyDebitToCash(cashBucket, null, parsed.event.cashLeg!.amount)
  assert.equal(cash.cash.available.toMajor(), 347420) // 1.000.000 − 652.580
  // Interno: nunca gasto/ingreso.
  assert.equal(parsed.event.kind !== "expense", true)
})

test("pago de tarjeta se omite fail-closed sin Monto, sin cuenta o con cuerpo ajeno", () => {
  // Sin la etiqueta "Monto" (queda solo "Utilizado") → sin_monto (no toma el Utilizado).
  assert.deepEqual(
    parseBancoChileEmail(
      pagoTarjetaNac({
        htmlBody: PAGO_TARJETA_NAC_HTML.replace(
          "<td>Monto</td>",
          "<td>Total</td>"
        ),
      })
    ),
    { ok: false, reason: "sin_monto" }
  )
  // Sin número de cuenta en Origen → sin_instrumento (la caja no resuelve).
  assert.deepEqual(
    parseBancoChileEmail(
      pagoTarjetaNac({
        htmlBody: PAGO_TARJETA_NAC_HTML.replace(
          "00-999-11111-00",
          "no-disponible"
        ),
      })
    ),
    { ok: false, reason: "sin_instrumento" }
  )
  // Asunto de pago de tarjeta pero cuerpo sin la frase de validación → plantilla_desconocida.
  assert.deepEqual(
    parseBancoChileEmail(
      pagoTarjetaNac({
        htmlBody: "<p>Contenido cualquiera con Monto $1.000</p>",
      })
    ),
    { ok: false, reason: "plantilla_desconocida" }
  )
})

test("mismo remitente TEF, otro asunto, no se procesa como pago de tarjeta", () => {
  const transfer = parseBancoChileEmail(
    message({
      from: TEF,
      subject: "Transferencia a Terceros",
      htmlBody:
        "Transferencia a DESTINATARIO por $ 5.000. Cuenta N° 001-2345. N° de operación 987654.",
    })
  )
  assert.equal(transfer.ok, true)
  if (transfer.ok) assert.equal(transfer.event.source, "transferencia")
  // Un asunto que no es exactamente el de pago de tarjeta sigue siendo desconocido.
  assert.deepEqual(
    parseBancoChileEmail(
      pagoTarjetaNac({ subject: "Pago de Tarjeta de Crédito" })
    ),
    { ok: false, reason: "asunto_desconocido" }
  )
})

// --- Plantilla NUEVA del comprobante de pago de tarjeta (vigente desde 2026) ---
// El banco cambió asunto y cuerpo: el asunto ya no nombra "de crédito" ni dice "nacional", y el
// detalle pasó de la tabla Origen/Destino a un párrafo con "Datos de Solicitud". Los datos son
// ficticios; la estructura es la del correo real.
const PAGO_TARJETA_NAC_V2_HTML = `
<table><tr><td>
  <p>Estimado(a) NOMBRE CLIENTE PRUEBA</p>
  <p>Le informamos que el d&iacute;a 01 de septiembre de 2026 se ha realizado un pago a la
  tarjeta de cr&eacute;dito Visa Signature Titular terminaci&oacute;n ****2120, por un monto
  Nacional de $1.804.293 con cargo a su Cuenta Corriente 00-999-11111-00. El detalle puede
  revisarlo a continuaci&oacute;n.</p>
  <p>Datos de Origen</p>
  <table><tr><td>Nombre</td><td>NOMBRE CLIENTE PRUEBA</td></tr>
  <tr><td>RUT</td><td>11.111.111-1</td></tr>
  <tr><td>Mail</td><td>correo@example.test</td></tr></table>
  <p>Datos de Solicitud</p>
  <table><tr><td>Fecha</td><td>01/09/2026</td></tr>
  <tr><td>Hora</td><td>01:58</td></tr>
  <tr><td>Monto Pagado</td><td>$1.804.293</td></tr>
  <tr><td>ID</td><td>00</td></tr></table>
</td></tr></table>`

const PAGO_TARJETA_INT_V2_HTML = `
<table><tr><td>
  <p>Estimado(a) NOMBRE CLIENTE PRUEBA</p>
  <p>Le informamos que el d&iacute;a 01 de septiembre de 2026 se ha realizado un pago a la
  tarjeta de cr&eacute;dito Visa Signature Titular terminaci&oacute;n ****2120, por un monto
  Internacional de USD 33,92 con cargo a su Cuenta Corriente 00-999-11111-00. El detalle puede
  revisarlo a continuaci&oacute;n.</p>
  <p>Datos de Origen</p>
  <table><tr><td>Nombre</td><td>NOMBRE CLIENTE PRUEBA</td></tr>
  <tr><td>RUT</td><td>11.111.111-1</td></tr>
  <tr><td>Mail</td><td>correo@example.test</td></tr>
  <tr><td>Tipo de Cambio</td><td>$ 951,35</td></tr></table>
  <p>Datos de Solicitud</p>
  <table><tr><td>Fecha</td><td>01/09/2026</td></tr>
  <tr><td>Hora</td><td>01:58</td></tr>
  <tr><td>Monto Pagado</td><td>USD 33,92</td></tr>
  <tr><td>Monto Pagado Pesos</td><td>$ 32.270</td></tr>
  <tr><td>ID</td><td>00</td></tr></table>
</td></tr></table>`

const pagoTarjetaNacV2 = (over: Partial<BankEmailMessage> = {}) =>
  message({
    id: "graph-tn2",
    internetMessageId: "<pago-nac-v2@example.test>",
    from: TEF,
    subject: "Comprobante Pago Tarjeta",
    htmlBody: PAGO_TARJETA_NAC_V2_HTML,
    ...over,
  })
const pagoTarjetaIntV2 = (over: Partial<BankEmailMessage> = {}) =>
  message({
    id: "graph-ti2",
    internetMessageId: "<pago-int-v2@example.test>",
    from: TEF,
    subject: "Comprobante Pago Tarjeta Internacional",
    htmlBody: PAGO_TARJETA_INT_V2_HTML,
    ...over,
  })

test("plantilla nueva nacional: toma Monto Pagado y la cuenta del párrafo", () => {
  const parsed = parseBancoChileEmail(pagoTarjetaNacV2())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.event.kind, "internal_payment")
  assert.equal(parsed.event.source, "pago_tarjeta")
  assert.equal(parsed.event.paymentTarget, "credit_national")
  assert.deepEqual(parsed.event.instrument, {
    kind: "credit_card",
    last4: "2120",
  })
  assert.equal(parsed.event.amount.currency, "CLP")
  assert.equal(parsed.event.amount.toMajor(), 1804293)
  // La cuenta de origen viene en el párrafo, no en una sección "Origen".
  assert.equal(parsed.event.cashLeg?.ref, "009991111100")
  assert.equal(parsed.event.cashLeg?.amount.toMajor(), 1804293)
  assert.equal(parsed.event.description, "Pago Tarjeta de Crédito ••••2120")
  // "ID: 00" no identifica nada: la identidad cae al Message-ID.
  assert.equal(parsed.event.externalId, "email:mid:<pago-nac-v2@example.test>")
  // El banco omite "Nacional" en el asunto, pero si lo agregara debe seguir entrando.
  const conSufijo = parseBancoChileEmail(
    pagoTarjetaNacV2({ subject: "Comprobante Pago Tarjeta Nacional" })
  )
  assert.equal(conSufijo.ok, true)
  if (conSufijo.ok)
    assert.equal(conSufijo.event.paymentTarget, "credit_national")
})

test("plantilla nueva internacional: deuda USD y caja CLP separadas", () => {
  const parsed = parseBancoChileEmail(pagoTarjetaIntV2())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.event.paymentTarget, "credit_international")
  assert.equal(parsed.event.amount.currency, "USD")
  assert.equal(parsed.event.amount.toDecimalString(), "33.92")
  // El tipo de cambio ($951,35) es ruido: no se convierte ni se suma.
  assert.equal(parsed.event.cashLeg?.amount.currency, "CLP")
  assert.equal(parsed.event.cashLeg?.amount.toMajor(), 32270)
  assert.equal(parsed.event.cashLeg?.ref, "009991111100")
})

test("plantilla nueva sigue siendo fail-closed sin monto ni cuenta", () => {
  assert.deepEqual(
    parseBancoChileEmail(
      pagoTarjetaNacV2({
        htmlBody: PAGO_TARJETA_NAC_V2_HTML.replace(/Monto Pagado/g, "Total"),
      })
    ),
    { ok: false, reason: "sin_monto" }
  )
  assert.deepEqual(
    parseBancoChileEmail(
      pagoTarjetaNacV2({
        htmlBody: PAGO_TARJETA_NAC_V2_HTML.replace(
          /00-999-11111-00/g,
          "no-disponible"
        ),
      })
    ),
    { ok: false, reason: "sin_instrumento" }
  )
})

test("detección agrupa cargos CLP/USD del mismo last4 en una tarjeta con dos monedas", () => {
  const parsed = [
    parseBancoChileEmail(message()),
    parseBancoChileEmail(
      message({
        id: "graph-2",
        htmlBody: "Compra por USD 8,50 en TEST con tu tarjeta **** 1234.",
      })
    ),
  ]
  assert.deepEqual(detectCandidates(parsed).candidates, [
    {
      kind: "credit_card",
      last4: "1234",
      currencies: ["CLP", "USD"],
      movementCount: 2,
    },
  ])
})

test("proyección consume caja, usa sobregiro, conserva deuda al abonar y separa crédito USD", () => {
  const cash = {
    limitAmount: Money.zero("CLP"),
    used: Money.zero("CLP"),
    available: Money.of(10000, "CLP"),
  }
  const overdraft = {
    limitAmount: Money.of(50000, "CLP"),
    used: Money.of(5000, "CLP"),
    available: Money.of(45000, "CLP"),
  }
  const debited = applyDebitToCash(cash, overdraft, Money.of(18000, "CLP"))
  assert.equal(debited.cash.available.toMajor(), 0)
  assert.equal(debited.overdraft?.used.toMajor(), 13000)

  const credited = applyInternalCredit(
    debited.cash,
    debited.overdraft,
    Money.of(15000, "CLP")
  )
  assert.equal(credited.overdraft?.used.toMajor(), 13000)
  assert.equal(credited.cash.available.toMajor(), 15000)
  const paid = applyInternalPayment(credited.overdraft!, Money.of(13000, "CLP"))
  assert.equal(paid.used.toMajor(), 0)
  assert.equal(paid.available.toMajor(), 50000)

  const usd = applyCreditPurchase(
    {
      limitAmount: Money.of(1000, "USD"),
      used: Money.of(100, "USD"),
      available: Money.of(900, "USD"),
    },
    Money.of(25.5, "USD")
  )
  assert.equal(usd.used.toDecimalString(), "125.50")
  assert.equal(usd.available.toDecimalString(), "874.50")
})

test("mapeo ambiguo por last4 se omite", () => {
  const parsed = parseBancoChileEmail(message())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  const accounts = ["a", "b"].map((id) => ({
    id,
    accountType: "credit_card",
    currency: "CLP" as const,
    externalRef: "1234",
    cardLast4: "1234",
  }))
  const buckets = accounts.map((account) => ({
    id: `bucket-${account.id}`,
    accountId: account.id,
    kind: "credit_national" as const,
    currency: "CLP" as const,
    limitAmount: Money.of(100000, "CLP"),
    used: Money.zero("CLP"),
    available: Money.of(100000, "CLP"),
  }))
  assert.equal(resolveEventTarget(parsed.event, accounts, buckets), null)
})

test("carga inicial usa los 3 meses previos al instante del OAuth y no persiste candidatos", async () => {
  const connectedAt = new Date("2026-06-30T23:00:00Z")
  const requestedSince: { value?: Date } = {}
  const messages = [
    message({ receivedAt: new Date("2026-06-30T22:00:00Z") }),
    message({
      id: "late",
      receivedAt: new Date("2026-07-01T01:00:00Z"),
    }),
  ]
  const result = await scanEmailCandidates(
    {
      ...repos([link({ createdAt: connectedAt })]),
      mail: {
        listMessagesSince: async (_id, since) => {
          requestedSince.value = since
          return messages
        },
        lastMessageDate: lastDateFrom(messages),
        startDelta: async () => "delta",
        runDelta: async () => ({ messages: [], deltaLink: "delta" }),
        fetchMessage: async () => null,
        ensureSubscription: async () => null,
        deleteSubscription: async () => {},
      },
    },
    "user-1",
    "link-1",
    { now: new Date("2026-07-14T12:00:00Z") }
  )
  // Carga inicial: arranca el 1° del mes de hace 3 meses (conexión en junio → marzo).
  assert.equal(requestedSince.value?.toISOString(), "2026-03-01T00:00:00.000Z")
  assert.equal(result.totalMessages, 1)
})

test("confirmación vincula al bucket y no redescuenta movimientos anteriores al snapshot", async () => {
  let persisted: EmailConfirmPersistInput | null = null
  let categorized = 0
  const checkingMessage = (id: string, receivedAt: string, amount: number) =>
    message({
      id,
      internetMessageId: `<${id}@example.test>`,
      subject: "Cargo en Cuenta",
      receivedAt: new Date(receivedAt),
      htmlBody: `Cargo por $ ${amount.toLocaleString("es-CL")} asociado a COMPRA PRUEBA. Cuenta terminada en 2345.`,
    })
  const confirmMessages = [
    checkingMessage("old", "2026-07-14T10:00:00Z", 1000),
    checkingMessage("new", "2026-07-14T11:30:00Z", 2000),
  ]
  const deps = {
    ...repos([link({ id: "link-confirm" })]),
    methods: methodsFake,
    mail: {
      listMessagesSince: async () => confirmMessages,
      lastMessageDate: lastDateFrom(confirmMessages),
      startDelta: async () => "delta",
      runDelta: async () => ({ messages: [], deltaLink: "delta" }),
      fetchMessage: async () => null,
      ensureSubscription: async () => null,
      deleteSubscription: async () => {},
    },
    store: {
      confirmSetup: async (input: EmailConfirmPersistInput) => {
        persisted = input
        return {
          bankId: "bank-1",
          accounts: input.accounts.length,
          cards: 1,
          movements: input.movements.length,
        }
      },
      listInstruments: async () => ({ accounts: [], buckets: [] }),
      upsertMovements: async () => ({ createdExternalIds: [], ambiguousExternalIds: [] }),
      updateBucketAmounts: async () => {},
      setAccountBalance: async () => {},
      markBankSynced: async () => {},
      disconnectLink: async () => {},
    },
    categorize: async () => ++categorized,
  } satisfies EmailConnectionDeps

  await confirmEmailSetup(
    deps,
    "user-1",
    "link-confirm",
    {
      snapshotAt: new Date("2026-07-14T11:00:00Z"),
      checking: { ref: "2345", cash: Money.of(10000, "CLP"), overdraft: null },
      cards: [],
    },
    { now: new Date("2026-07-14T12:00:00Z") }
  )
  assert.ok(persisted)
  const saved = persisted as EmailConfirmPersistInput
  assert.equal(saved.linkId, "link-confirm")
  assert.equal(saved.movements.length, 2)
  assert.equal(saved.movements[0].bucketKind, "cash")
  assert.deepEqual(saved.movements.map(m => m.bankReceivedAt), confirmMessages.map(m => m.receivedAt))
  assert.equal(
    saved.accounts[0].buckets
      .find((bucket) => bucket.kind === "cash")
      ?.available.toMajor(),
    8000
  )
  assert.equal(categorized, 1)
})

// Leer tres meses de Gmail toma minutos y tiene cuota: mientras el resultado sirva, se lee una vez.
function restriccionesLecturaCompartida(fallidas: number, lecturas: number) {
  const errores = []
  if (lecturas > fallidas + 1) errores.push("Se releyó el buzón sin necesidad")
  if (lecturas <= fallidas) errores.push("No se volvió a leer después de una falla")
  return errores
}

test("Modelo · la ventana inicial se lee una sola vez, salvo que la lectura falle", () => {
  if (!isDeepStrictEqual(restriccionesLecturaCompartida(0, 1), []))
    throw new Error("Una lectura exitosa basta")
  if (!isDeepStrictEqual(restriccionesLecturaCompartida(0, 2), ["Se releyó el buzón sin necesidad"]))
    throw new Error("Dos lecturas exitosas gastan el doble de cuota")
  if (!isDeepStrictEqual(restriccionesLecturaCompartida(1, 1), ["No se volvió a leer después de una falla"]))
    throw new Error("Una falla no puede quedar guardada")
})

function escaneoCompartido(fallas = 0) {
  const aviso = message({
    id: "cargo",
    subject: "Cargo en Cuenta",
    receivedAt: new Date("2026-07-14T10:00:00Z"),
    htmlBody: "Cargo por $ 1.000 asociado a COMPRA PRUEBA. Cuenta terminada en 2345.",
  })
  const creado = link({ id: "link-scan" })
  let lecturas = 0
  let importados = 0
  const deps = {
    ...repos([creado]),
    methods: methodsFake,
    scans: new Map() as ScanCache,
    mail: {
      ...mailWith([aviso]),
      // Solo cuenta la ventana inicial: la confirmación también lee lo llegado después del vínculo.
      listMessagesSince: async (_id: string, since: Date) => {
        if (since >= creado.createdAt) return []
        if (++lecturas <= fallas) throw new Error("Gmail respondió 403")
        return [aviso]
      },
    },
    store: {
      confirmSetup: async (input: EmailConfirmPersistInput) => {
        importados = input.movements.length
        return { bankId: "bank-1", accounts: 1, cards: 0, movements: importados }
      },
    } as unknown as EmailSetupStore,
  } satisfies EmailConnectionDeps
  const now = new Date(creado.createdAt.getTime() + 60_000)
  return {
    escanear: () => scanEmailCandidates({ ...deps, store: undefined }, "user-1", "link-scan", { now }),
    confirmar: () => confirmEmailSetup(deps, "user-1", "link-scan", {
      snapshotAt: now,
      checking: { ref: "2345", cash: Money.of(10000, "CLP"), overdraft: null },
      cards: [],
    }, { now }),
    lecturas: () => lecturas,
    importados: () => importados,
  }
}

test("Si la pantalla vuelve a consultar y luego se confirman los saldos, el buzón se lee una sola vez", async () => {
  const e = escaneoCompartido()
  const [primero, segundo] = await Promise.all([e.escanear(), e.escanear()])
  await e.confirmar()
  assert.deepEqual(restriccionesLecturaCompartida(0, e.lecturas()), [])
  assert.equal(primero.candidates.length, 1)
  assert.deepEqual(segundo, primero)
  assert.equal(e.importados(), 1)
})

test("Si la revisión del correo falla, Reintentar vuelve a leer el buzón", async () => {
  const e = escaneoCompartido(1)
  await assert.rejects(e.escanear(), /403/)
  const resultado = await e.escanear()
  assert.deepEqual(restriccionesLecturaCompartida(1, e.lecturas()), [])
  assert.equal(resultado.candidates.length, 1)
})

// Consultar a una lectura en curso entrega su avance; consultar a una que ya falló, su error.
function restriccionesConsulta(estado: "leyendo" | "falló", respuesta: unknown, lecturas: number) {
  const errores = []
  if (lecturas !== 1) errores.push("Volvió a leer el buzón")
  if (estado === "leyendo" && !isDeepStrictEqual(respuesta, { pending: true, progress: { read: 40, total: 118 } }))
    errores.push("No informó en qué va")
  if (estado === "falló" && !(respuesta instanceof Error)) errores.push("Escondió la falla")
  return errores
}

test("Modelo · consultar la revisión informa el avance o la falla sin releer", () => {
  const avance = { pending: true, progress: { read: 40, total: 118 } }
  if (!isDeepStrictEqual(restriccionesConsulta("leyendo", avance, 1), []))
    throw new Error("Informar el avance es correcto")
  if (!isDeepStrictEqual(restriccionesConsulta("falló", avance, 2), ["Volvió a leer el buzón", "Escondió la falla"]))
    throw new Error("Una falla no se puede tapar con una lectura nueva")
})

test("Mientras se lee el correo la pantalla sabe en qué va y, si la lectura falla entre dos consultas, muestra el error", async () => {
  const creado = link({ id: "link-avance" })
  let lecturas = 0
  let fallar: (motivo: Error) => void = () => {}
  const deps = {
    ...repos([creado]),
    scans: new Map() as ScanCache,
    mail: {
      ...mailWith([]),
      listMessagesSince: (
        _id: string, _since: Date, _until?: Date, _senders?: string[],
        onProgress?: (p: { read: number; total: number }) => void
      ) => {
        lecturas++
        onProgress?.({ read: 40, total: 118 })
        return new Promise<never>((_, reject) => { fallar = reject })
      },
    },
  }
  const consultar = (persona = "user-1") =>
    pollEmailScan(deps, persona, "link-avance", 5).catch((e: unknown) => e)
  assert.deepEqual(restriccionesConsulta("leyendo", await consultar(), lecturas), [])
  assert.ok((await consultar("otra-persona")) instanceof Error)
  fallar(new Error("Gmail respondió 403"))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(restriccionesConsulta("falló", await consultar(), lecturas), [])
  // Ya avisada, «Reintentar» lee de nuevo.
  await consultar()
  assert.equal(lecturas, 2)
})

// Tabla de decisión: MACHBANK es una cuenta con débito; todo lo demás se rechaza antes de crear nada.
test("MACHBANK se configura con su cuenta, nunca con sobregiro ni tarjeta de crédito", async () => {
  const clp = (n: number) => Money.of(n, "CLP")
  const cupo = { limit: clp(100_000), used: clp(0) }
  const cuenta = (overdraft: typeof cupo | null) => ({ ref: "2345", cash: clp(10_000), overdraft })
  const tarjeta = { last4: "2120", national: cupo, international: null }
  const casos = [
    { banco: "machbank", checking: cuenta(null), cards: [], acepta: true },
    { banco: "machbank", checking: cuenta(cupo), cards: [], acepta: false },
    { banco: "machbank", checking: cuenta(null), cards: [tarjeta], acepta: false },
    { banco: "machbank", checking: null, cards: [tarjeta], acepta: false },
    { banco: "bancochile", checking: cuenta(cupo), cards: [tarjeta], acepta: true },
  ]
  for (const { banco, checking, cards, acepta } of casos) {
    let creado = false
    const vinculo = link({ id: "link-mach", bankProvider: banco })
    const deps = {
      ...repos([vinculo]),
      methods: methodsFake,
      mail: mailWith([]),
      store: {
        confirmSetup: async () => {
          creado = true
          return { bankId: "bank-1", accounts: 1, cards: 0, movements: 0 }
        },
      } as unknown as EmailSetupStore,
    } satisfies EmailConnectionDeps
    const confirmar = confirmEmailSetup(deps, "user-1", "link-mach", {
      snapshotAt: vinculo.createdAt, checking, cards,
    })
    if (acepta) await confirmar
    else await assert.rejects(confirmar, /solo con la cuenta/)
    assert.equal(creado, acepta)
  }
})

async function assertSyncIdempotent(expiredDelta: boolean) {
  const activeLink = link({
    id: "link-sync",
    bankId: "bank-1",
    status: "active",
    lastBalanceReconciledAt: new Date("2026-07-14T10:00:00Z"),
    mailbox: mailbox({
      deltaLink: "delta-1",
      status: expiredDelta ? "error" : "active",
      lastSyncedAt: new Date("2026-07-14T10:00:00Z"),
    }),
  })
  const bucket: EmailStoredBucket = {
    id: "cash-1",
    accountId: "account-1",
    kind: "cash",
    currency: "CLP",
    limitAmount: Money.zero("CLP"),
    used: Money.zero("CLP"),
    available: Money.of(10000, "CLP"),
  }
  const seen = new Set<string>()
  let categorized = 0
  let restarted = false
  let savedStatus = ""
  const incoming = message({
    id: "sync-message",
    internetMessageId: "<sync-message@example.test>",
    subject: "Cargo en Cuenta",
    receivedAt: new Date("2026-07-14T11:00:00Z"),
    htmlBody:
      "Cargo por $ 1.000 asociado a COMPRA PRUEBA. Cuenta terminada en 2345.",
  })
  const deps: EmailConnectionDeps = {
    ...repos([activeLink]),
    methods: methodsFake,
    mail: {
      listMessagesSince: async (_id, since, _until, senders) => {
        assert.equal(expiredDelta, true)
        assert.equal(restarted, true)
        assert.equal(since.toISOString(), activeLink.mailbox.createdAt.toISOString())
        assert.deepEqual(senders, BANCOCHILE.senders)
        return [incoming]
      },
      lastMessageDate: async () => null,
      startDelta: async () => { restarted = true; return "delta-2" },
      runDelta: async () => {
        if (expiredDelta) throw new EmailDeltaExpiredError()
        return { messages: [incoming], deltaLink: "delta-2" }
      },
      fetchMessage: async () => null,
      ensureSubscription: async () => null,
      deleteSubscription: async () => {},
    },
    store: {
      confirmSetup: async () => ({
        bankId: "bank-1",
        accounts: 1,
        cards: 1,
        movements: 0,
      }),
      listInstruments: async () => ({
        accounts: [
          {
            id: "account-1",
            accountType: "checking",
            currency: "CLP" as const,
            externalRef: "2345",
            cardLast4: "2345",
          },
        ],
        buckets: [bucket],
      }),
      upsertMovements: async (
        _userId: string,
        movements: { externalId: string }[]
      ) => {
        const createdExternalIds = movements
          .filter((movement) => !seen.has(movement.externalId))
          .map((movement) => movement.externalId)
        createdExternalIds.forEach((id) => seen.add(id))
        return { createdExternalIds, ambiguousExternalIds: [] }
      },
      updateBucketAmounts: async (
        _id: string,
        amounts: { available: Money }
      ) => {
        bucket.available = amounts.available
      },
      setAccountBalance: async () => {},
      markBankSynced: async () => {},
      disconnectLink: async () => {},
    },
    categorize: async () => ++categorized,
  } satisfies EmailConnectionDeps

  deps.mailboxes.update = async (_id: string, patch: Partial<EmailMailbox>) => {
    savedStatus = patch.status ?? savedStatus
    return activeLink.mailbox
  }
  deps.mailboxes.updateIfState = async (_id, _expected, patch) => {
    savedStatus = patch.status ?? savedStatus
    return true
  }
  await syncMailbox(deps, "mbx-1", {
    now: new Date("2026-07-14T12:00:00Z"),
  })
  await syncMailbox(deps, "mbx-1", {
    now: new Date("2026-07-14T12:05:00Z"),
  })
  assert.equal(bucket.available.toMajor(), 9000)
  assert.equal(seen.size, 1)
  assert.equal(categorized, 1)
  assert.equal(savedStatus, "active")
}

test("sync repetido es idempotente: crea y proyecta una sola vez", () => assertSyncIdempotent(false))
test("recuperar delta expirado es idempotente y captura cursor antes de releer", () => assertSyncIdempotent(true))

test("reproceso: relee desde la fecha, acota por remitente y no mueve el cursor delta", async () => {
  const base = repos([
    link({
      id: "link-reproc",
      bankId: "bank-1",
      status: "active",
      mailbox: mailbox({ deltaLink: "delta-1" }),
    }),
  ])
  let deltaCorrido = false
  const releidos: { since: Date; senders?: string[] } = {
    since: new Date(0),
    senders: undefined,
  }
  let guardado: { deltaLink?: string | null; discardedCount?: number } = {}
  // Un correo que ningún banco reclama: al releer no debe volver a sumarse al contador.
  const ajeno = message({
    id: "ajeno",
    internetMessageId: "<ajeno@example.test>",
    from: "newsletter@example.test",
    subject: "Oferta",
    htmlBody: "<p>nada que ver</p>",
  })
  const deps = {
    ...base,
    mailboxes: {
      ...base.mailboxes,
      update: async (_id: string, data: Record<string, unknown>) => {
        guardado = data
        return base.mailboxes.findById("mbx-1") as never
      },
    },
    methods: methodsFake,
    mail: {
      listMessagesSince: async (
        _id: string,
        since: Date,
        _until?: Date,
        senders?: string[]
      ) => {
        releidos.since = since
        releidos.senders = senders
        return [ajeno]
      },
      lastMessageDate: async () => null,
      startDelta: async () => "delta-nuevo",
      runDelta: async () => {
        deltaCorrido = true
        return { messages: [], deltaLink: "delta-2" }
      },
      fetchMessage: async () => null,
      ensureSubscription: async () => null,
      deleteSubscription: async () => {},
    },
    store: {
      confirmSetup: async () => ({
        bankId: "bank-1",
        accounts: 0,
        cards: 0,
        movements: 0,
      }),
      listInstruments: async () => ({ accounts: [], buckets: [] }),
      upsertMovements: async () => ({ createdExternalIds: [], ambiguousExternalIds: [] }),
      updateBucketAmounts: async () => {},
      setAccountBalance: async () => {},
      markBankSynced: async () => {},
      disconnectLink: async () => {},
    },
    categorize: async () => 0,
  } satisfies EmailConnectionDeps

  const desde = new Date("2026-08-04T00:00:00Z")
  await syncMailbox(deps, "mbx-1", {
    now: new Date("2026-09-03T00:00:00Z"),
    reprocessSince: desde,
  })

  // Relee desde la fecha pedida, no avanza el delta y conserva el cursor para la próxima sync.
  assert.equal(deltaCorrido, false)
  assert.equal(releidos.since.toISOString(), desde.toISOString())
  assert.equal(guardado.deltaLink, "delta-1")
  // Acotado a los remitentes del banco vinculado, no al buzón entero.
  assert.equal(releidos.senders?.includes(TEF), true)
  // El correo ajeno ya se había contado en su día: releerlo no infla el contador.
  assert.equal(guardado.discardedCount, 0)

  // Buzón sin bancos vinculados: sin remitentes que filtrar, Graph bajaría el buzón entero para
  // repartirlo entre cero vínculos. No debe consultarse.
  let consultado = false
  const sinBancos = {
    ...deps,
    ...repos([link({ id: "link-sin-banco", bankId: null })]),
    mail: {
      ...deps.mail,
      listMessagesSince: async () => {
        consultado = true
        return []
      },
    },
  } satisfies EmailConnectionDeps
  await syncMailbox(sinBancos, "mbx-1", {
    now: new Date("2026-09-03T00:00:00Z"),
    reprocessSince: desde,
  })
  assert.equal(consultado, false)
})

// Vínculo activo base para los tests de sync del pago de tarjeta.
const activeLinkTj = (
  over: Partial<EmailBankLinkWithMailbox> = {}
): EmailBankLinkWithMailbox =>
  link({
    id: "link-tj",
    bankId: "bank-1",
    status: "active",
    createdAt: new Date("2026-06-01T00:00:00Z"),
    lastBalanceReconciledAt: new Date("2026-07-14T10:00:00Z"),
    mailbox: mailbox({
      deltaLink: "delta-1",
      lastSyncedAt: new Date("2026-07-14T10:00:00Z"),
    }),
    ...over,
  })

const syncDepsForCardPayment = (
  instruments: {
    accounts: {
      id: string
      accountType: string
      currency: "CLP"
      externalRef: string
      cardLast4: string
    }[]
    buckets: EmailStoredBucket[]
  },
  captured: {
    seen: Set<string>
    upserted: { externalId: string; direction: string; isInternal: boolean }[]
    byId: Map<string, EmailStoredBucket>
    notified?: string[]
  },
  messages: BankEmailMessage[] = [pagoTarjetaNac()]
) =>
  ({
    ...repos([activeLinkTj()]),
    methods: methodsFake,
    mail: {
      listMessagesSince: async () => [],
      lastMessageDate: async () => null,
      startDelta: async () => "delta-2",
      runDelta: async () => ({ messages, deltaLink: "delta-2" }),
      fetchMessage: async () => null,
      ensureSubscription: async () => null,
      deleteSubscription: async () => {},
    },
    store: {
      confirmSetup: async () => ({
        bankId: "bank-1",
        accounts: 2,
        cards: 1,
        movements: 0,
      }),
      listInstruments: async () => instruments,
      upsertMovements: async (
        _userId: string,
        movements: {
          externalId: string
          direction: string
          isInternal: boolean
        }[]
      ) => {
        captured.upserted.push(...movements)
        const createdExternalIds = movements
          .filter((m) => !captured.seen.has(m.externalId))
          .map((m) => m.externalId)
        createdExternalIds.forEach((id) => captured.seen.add(id))
        return { createdExternalIds, ambiguousExternalIds: [] }
      },
      updateBucketAmounts: async (
        id: string,
        amounts: { used: Money; available: Money }
      ) => {
        const b = captured.byId.get(id)
        if (b) {
          b.used = amounts.used
          b.available = amounts.available
        }
      },
      setAccountBalance: async () => {},
      markBankSynced: async () => {},
      disconnectLink: async () => {},
    },
    notify: async (_userId: string, movements: { description: string }[]) => {
      captured.notified?.push(...movements.map((m) => m.description))
    },
  }) satisfies EmailConnectionDeps

test("recuperación delta no guarda un cursor si falla la relectura o la importación", async () => {
  for (const stage of ["cursor", "listing", "import"] as const) {
    const deps: EmailConnectionDeps = syncDepsForCardPayment(
      { accounts: [], buckets: [] },
      { seen: new Set(), upserted: [], byId: new Map() },
      []
    )
    const patches: Record<string, unknown>[] = []
    deps.mailboxes.update = async (_id, patch) => {
      patches.push(patch)
      return mailbox()
    }
    deps.mail.runDelta = async () => { throw new EmailDeltaExpiredError() }
    deps.mail.startDelta = async () => {
      if (stage === "cursor") throw new Error("cursor failed")
      return "fresh-delta"
    }
    deps.mail.listMessagesSince = async () => {
      if (stage === "listing") throw new Error("listing failed")
      return [message()]
    }
    deps.store.listInstruments = async () => { throw new Error("import failed") }
    await assert.rejects(syncMailbox(deps, "mbx-1"), new RegExp(`${stage} failed`))
    assert.ok(patches.every((patch) => !("deltaLink" in patch)))
  }
})

test("sync de usuario omite reauth_required y recupera el siguiente buzón en error", async () => {
  const deps: EmailConnectionDeps = syncDepsForCardPayment(
    { accounts: [], buckets: [] },
    { seen: new Set(), upserted: [], byId: new Map() },
    []
  )
  const recoverable = mailbox({ status: "error", deltaLink: "expired" })
  deps.mailboxes.listByUser = async () => [
    mailbox({ id: "reauth-first", status: "reauth_required" }),
    recoverable,
  ]
  deps.mailboxes.findById = async (id) => {
    assert.equal(id, recoverable.id)
    return recoverable
  }
  const consulted: string[] = []
  deps.mail.runDelta = async (id) => {
    consulted.push(id)
    throw new EmailDeltaExpiredError()
  }
  deps.mailboxes.update = async (_id, patch) => {
    Object.assign(recoverable, patch)
    return recoverable
  }
  deps.mailboxes.updateIfState = async (_id, expected, patch) => {
    if (recoverable.status !== expected.status || recoverable.lastError !== expected.lastError) return false
    Object.assign(recoverable, patch)
    return true
  }
  await syncUserMailboxes(deps, "user-1")
  assert.deepEqual(consulted, ["mbx-1"])
  assert.equal(recoverable.status, "active")
  assert.equal(recoverable.deltaLink, "delta-2")
})

test("pago de tarjeta: sync expande dos patas (caja + deuda) y es idempotente", async () => {
  const buckets: EmailStoredBucket[] = [
    {
      id: "b-cash",
      accountId: "acct-cta",
      kind: "cash",
      currency: "CLP",
      limitAmount: Money.zero("CLP"),
      used: Money.zero("CLP"),
      available: Money.of(1000000, "CLP"),
    },
    {
      id: "b-nat",
      accountId: "acct-tj",
      kind: "credit_national",
      currency: "CLP",
      limitAmount: Money.of(2000000, "CLP"),
      used: Money.of(800000, "CLP"),
      available: Money.of(1200000, "CLP"),
    },
  ]
  const captured = {
    seen: new Set<string>(),
    upserted: [] as {
      externalId: string
      direction: string
      isInternal: boolean
    }[],
    byId: new Map(buckets.map((b) => [b.id, b])),
  }
  const deps = syncDepsForCardPayment(
    {
      accounts: [
        {
          id: "acct-cta",
          accountType: "checking",
          currency: "CLP",
          externalRef: "009991111100",
          cardLast4: "1100",
        },
        {
          id: "acct-tj",
          accountType: "credit_card",
          currency: "CLP",
          externalRef: "2120",
          cardLast4: "2120",
        },
      ],
      buckets,
    },
    captured
  )

  await syncMailbox(deps, "mbx-1", {
    now: new Date("2026-07-14T13:00:00Z"),
  })
  await syncMailbox(deps, "mbx-1", {
    now: new Date("2026-07-14T13:05:00Z"),
  })

  // Dos patas con identidad distinta (sufijo por pata); reprocesar no crea nuevas.
  assert.deepEqual([...captured.seen].sort(), [
    "email:txn:BCAMOVIL012026062800111122223:card",
    "email:txn:BCAMOVIL012026062800111122223:cash",
  ])
  // La caja de origen bajó una sola vez y la deuda de la tarjeta se redujo (liberó cupo).
  assert.equal(captured.byId.get("b-cash")!.available.toMajor(), 347420)
  assert.equal(captured.byId.get("b-nat")!.used.toMajor(), 147420)
})

test("pago de tarjeta por correo: sus dos patas quedan como internas de tipo card_payment (WDC-183)", async () => {
  const captured = {
    seen: new Set<string>(),
    upserted: [] as { externalId: string; direction: string; isInternal: boolean }[],
    byId: new Map<string, EmailStoredBucket>(),
  }
  const deps = syncDepsForCardPayment(
    {
      accounts: [
        { id: "acct-cta", accountType: "checking", currency: "CLP", externalRef: "009991111100", cardLast4: "1100" },
        { id: "acct-tj", accountType: "credit_card", currency: "CLP", externalRef: "2120", cardLast4: "2120" },
      ],
      buckets: [
        { id: "b-cash", accountId: "acct-cta", kind: "cash", currency: "CLP", limitAmount: Money.zero("CLP"), used: Money.zero("CLP"), available: Money.of(1000000, "CLP") },
        { id: "b-nat", accountId: "acct-tj", kind: "credit_national", currency: "CLP", limitAmount: Money.of(2000000, "CLP"), used: Money.of(800000, "CLP"), available: Money.of(1200000, "CLP") },
      ],
    },
    captured
  )
  await syncMailbox(deps, "mbx-1", { now: new Date("2026-07-14T13:00:00Z") })
  assert.deepEqual(
    (captured.upserted as unknown as { externalId: string; isInternal: boolean; internalKind: string }[])
      .map((m) => [m.externalId, m.isInternal, m.internalKind])
      .sort(),
    [
      ["email:txn:BCAMOVIL012026062800111122223:card", true, "card_payment"],
      ["email:txn:BCAMOVIL012026062800111122223:cash", true, "card_payment"],
    ]
  )
})

test("pago de tarjeta: sin la cuenta de origen confirmada se omite el pago completo", async () => {
  // Solo la tarjeta está confirmada; la cuenta corriente de origen no. Ni la deuda ni la caja se
  // registran (nunca medio pago).
  const buckets: EmailStoredBucket[] = [
    {
      id: "b-nat",
      accountId: "acct-tj",
      kind: "credit_national",
      currency: "CLP",
      limitAmount: Money.of(2000000, "CLP"),
      used: Money.of(800000, "CLP"),
      available: Money.of(1200000, "CLP"),
    },
  ]
  const captured = {
    seen: new Set<string>(),
    upserted: [] as {
      externalId: string
      direction: string
      isInternal: boolean
    }[],
    byId: new Map(buckets.map((b) => [b.id, b])),
  }
  const deps = syncDepsForCardPayment(
    {
      accounts: [
        {
          id: "acct-tj",
          accountType: "credit_card",
          currency: "CLP",
          externalRef: "2120",
          cardLast4: "2120",
        },
      ],
      buckets,
    },
    captured
  )

  await syncMailbox(deps, "mbx-1", {
    now: new Date("2026-07-14T13:00:00Z"),
  })

  assert.deepEqual(captured.upserted, []) // ninguna pata
  assert.equal(captured.byId.get("b-nat")!.used.toMajor(), 800000) // deuda intacta
})

// INVARIANTE del contrato de correo bancario (vale para todo banco, no solo Banco de Chile): del
// correo solo sale el gasto. La plata que ENTRA no se deduce del correo — el aviso de una
// transferencia recibida es idéntico venga del sueldo o de un amigo devolviendo un préstamo—, así
// que el abono se descarta y el dinero se declara en el módulo de Ingresos.
// Este test falla si alguien vuelve a dejar que un correo cree un movimiento de entrada.
test("una transferencia recibida no crea ningún movimiento", async () => {
  const abono = message({
    id: "abono-1",
    internetMessageId: "<abono-1@example.test>",
    from: "serviciodetransferencias@bancochile.cl",
    subject: "Aviso de transferencia de fondos",
    receivedAt: new Date("2026-07-14T11:00:00Z"),
    htmlBody:
      "Abono por $ 50.000 en cuenta terminada en 1100. N° de operación 555111.",
  })
  const buckets: EmailStoredBucket[] = [
    {
      id: "b-cash",
      accountId: "acct-cta",
      kind: "cash",
      currency: "CLP",
      limitAmount: Money.zero("CLP"),
      used: Money.zero("CLP"),
      available: Money.of(10000, "CLP"),
    },
  ]
  const captured = {
    seen: new Set<string>(),
    upserted: [] as {
      externalId: string
      direction: string
      isInternal: boolean
    }[],
    byId: new Map(buckets.map((b) => [b.id, b])),
    notified: [] as string[],
  }
  const deps = syncDepsForCardPayment(
    {
      accounts: [
        {
          id: "acct-cta",
          accountType: "checking",
          currency: "CLP",
          externalRef: "009991111100",
          cardLast4: "1100",
        },
      ],
      buckets,
    },
    captured,
    [abono]
  )

  await syncMailbox(deps, "mbx-1", {
    now: new Date("2026-07-14T13:00:00Z"),
  })

  // Ni movimiento ni notificación: el correo no alcanza para decidir qué es esa plata.
  assert.deepEqual(captured.upserted, [])
  assert.deepEqual(captured.notified, [])
  // Y el saldo queda intacto: lo mueve el ingreso que el usuario declara, no el correo.
  assert.equal(captured.byId.get("b-cash")!.available.toMajor(), 10000)
  // El motivo es propio y no se confunde con un correo roto: el descarte es a propósito.
  assert.deepEqual(parseBancoChileEmail(abono), {
    ok: false,
    reason: "abono_ignorado",
  })
})

// --- Cuenta principal: el correo no la numera (MACHBANK) ---

const transferenciaMach = (): BankEmailMessage => ({
  id: "graph-mach-1",
  internetMessageId: "<mach-1@example.test>",
  from: "no-reply@mail.machbank.cl",
  subject: "Realizaste una transferencia a Ana Pérez",
  receivedAt: new Date("2026-07-14T12:00:00Z"),
  htmlBody: `<p>Acabas de hacer una transferencia desde tu cuenta principal MACHBANK.</p>
    <table><tr><td>Monto</td><td>$1.000</td></tr>
    <tr><td>Código de confirmación</td><td>112233445566</td></tr></table>`,
})

const checkingAccount = (id: string, ref: string) => ({
  id,
  accountType: "checking",
  currency: "CLP" as const,
  externalRef: ref,
  cardLast4: ref.slice(-4),
})

const cashBucketOf = (accountId: string): EmailStoredBucket => ({
  id: `cash-${accountId}`,
  accountId,
  kind: "cash",
  currency: "CLP",
  limitAmount: Money.zero("CLP"),
  used: Money.zero("CLP"),
  available: Money.of(50000, "CLP"),
})

test("cuenta principal: con una sola cuenta corriente resuelve y descuenta su caja", () => {
  const parsed = parseMachbankEmail(transferenciaMach())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  const accounts = [checkingAccount("acct-1", "4321")]
  const buckets = [cashBucketOf("acct-1")]
  assert.deepEqual(resolveEventTarget(parsed.event, accounts, buckets), {
    accountId: "acct-1",
    bucketId: "cash-acct-1",
  })
  const res = applyDebitToCash(buckets[0], null, parsed.event.amount)
  assert.equal(res.cash.available.toMajor(), 49000)
})

test("cuenta principal: con cero o dos cuentas corrientes se omite en vez de adivinar", () => {
  const parsed = parseMachbankEmail(transferenciaMach())
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(resolveEventTarget(parsed.event, [], []), null)
  const dos = [
    checkingAccount("acct-1", "4321"),
    checkingAccount("acct-2", "8765"),
  ]
  const buckets = [cashBucketOf("acct-1"), cashBucketOf("acct-2")]
  assert.equal(resolveEventTarget(parsed.event, dos, buckets), null)
})

test("cuenta principal: no propone un candidato de cuenta con un número inventado", () => {
  const summary = detectCandidates([parseMachbankEmail(transferenciaMach())])
  assert.deepEqual(summary.candidates, [])
  // Pero el movimiento sí se contabiliza como gasto del escaneo.
  assert.equal(summary.expenseCount, 1)
  assert.equal(summary.skippedCount, 0)
  // Y queda contado aparte: es lo que la revisión usa para explicar por qué llega vacía.
  assert.equal(summary.primaryCheckingCount, 1)
})

test("cuenta principal: se cuentan los movimientos sin número, no los correos omitidos", () => {
  const promoMach = message({
    from: "no-reply@mail.machbank.cl",
    subject: "Conoce los beneficios del mes",
    htmlBody: "<p>Promoción vigente hasta fin de mes.</p>",
  })
  const summary = detectCandidates([
    parseMachbankEmail(transferenciaMach()),
    parseMachbankEmail(transferenciaMach()),
    parseMachbankEmail(promoMach),
  ])
  assert.equal(summary.primaryCheckingCount, 2)
  assert.equal(summary.skippedCount, 1)
})

test("cuenta principal: un instrumento numerado no entra en el conteo sin número", () => {
  const compraMach = message({
    from: "no-reply@mail.machbank.cl",
    subject: "Tu compra con MACHBANK 📲",
    htmlBody: `<p>Compraste con tu Visa D&eacute;bito.</p>
      <table><tr><td>Monto CLP</td><td>$9.990</td></tr>
      <tr><td>Comercio</td><td>UBER EATS</td></tr>
      <tr><td>Últimos 4 dígitos de la tarjeta</td><td>4321</td></tr></table>`,
  })
  const summary = detectCandidates([parseMachbankEmail(compraMach)])
  assert.equal(summary.primaryCheckingCount, 0)
  assert.deepEqual(summary.candidates, [
    { kind: "checking", ref: "4321", last4: "4321", movementCount: 1 },
  ])
})

// --- Ventana del escaneo: el mes de la última notificación CON movimientos ---

const cargo = (id: string, receivedAt: string): BankEmailMessage =>
  message({
    id,
    internetMessageId: `<${id}@example.test>`,
    subject: "Cargo en Cuenta",
    receivedAt: new Date(receivedAt),
    htmlBody:
      "Cargo por $ 12.345 asociado a COMPRA PRUEBA. Cuenta terminada en 2345.",
  })

// Correo del banco que no produce movimiento: el remitente es suyo, el asunto no está catalogado.
const promo = (id: string, receivedAt: string): BankEmailMessage =>
  message({
    id,
    subject: "Conoce los beneficios del mes",
    receivedAt: new Date(receivedAt),
    htmlBody: "<p>Promoción vigente hasta fin de mes.</p>",
  })

const mailWith = (messages: BankEmailMessage[]) => ({
  listMessagesSince: async (_id: string, since: Date, until?: Date) =>
    messages.filter(
      (m) =>
        m.receivedAt.getTime() >= since.getTime() &&
        (!until || m.receivedAt.getTime() <= until.getTime())
    ),
  lastMessageDate: lastDateFrom(messages),
  startDelta: async () => "delta",
  runDelta: async () => ({ messages: [], deltaLink: "delta" }),
  fetchMessage: async () => null,
  ensureSubscription: async () => null,
  deleteSubscription: async () => {},
})

const CONNECTED_AT = new Date("2026-08-14T12:00:00Z")

const scanWith = (messages: BankEmailMessage[]) =>
  scanEmailCandidates(
    {
      ...repos([link({ createdAt: CONNECTED_AT })]),
      mail: mailWith(messages),
    },
    "user-1",
    "link-1",
    { now: CONNECTED_AT }
  )

test("sin movimientos este mes, el escaneo trae los de los 3 meses previos", async () => {
  const result = await scanWith([cargo("jun", "2026-06-20T10:00:00Z")])
  assert.equal(result.since, "2026-05-01T00:00:00.000Z")
  assert.equal(result.totalMessages, 1)
  assert.equal(result.candidates.length, 1)
})

test("un correo de marketing reciente no acota la ventana de 3 meses", async () => {
  const result = await scanWith([
    cargo("jun", "2026-06-20T10:00:00Z"),
    promo("ago", "2026-08-10T10:00:00Z"),
  ])
  assert.equal(result.since, "2026-05-01T00:00:00.000Z")
  assert.equal(result.expenseCount, 1)
  assert.equal(result.candidates.length, 1)
})

test("un correo posterior al instante del vínculo no mueve la ventana", async () => {
  const result = await scanEmailCandidates(
    {
      ...repos([link({ createdAt: CONNECTED_AT })]),
      mail: mailWith([
        cargo("jun", "2026-06-20T10:00:00Z"),
        cargo("tarde", "2026-08-20T10:00:00Z"),
      ]),
    },
    "user-1",
    "link-1",
    { now: new Date("2026-08-25T12:00:00Z") }
  )
  assert.equal(result.since, "2026-05-01T00:00:00.000Z")
  assert.equal(result.totalMessages, 1)
})

test("sin correos del banco en los 3 meses, la ventana es la misma y viene vacía", async () => {
  const vacio = await scanWith([])
  assert.equal(vacio.since, "2026-05-01T00:00:00.000Z")
  assert.equal(vacio.candidates.length, 0)
  // Más viejo que la ventana: no se va a buscarlo hasta el fondo del buzón.
  const viejo = await scanWith([cargo("2025", "2025-11-20T10:00:00Z")])
  assert.equal(viejo.since, "2026-05-01T00:00:00.000Z")
  assert.equal(viejo.candidates.length, 0)
})

function restriccionesAlta(coincidencias: number, movimientos: unknown[]) {
  return coincidencias !== 1 && movimientos.length > 0
    ? ["Se asignó un aviso sin cuenta inequívoca"]
    : []
}

test("Modelo · el alta solo asigna cargos a una cuenta inequívoca", () => {
  if (!isDeepStrictEqual(restriccionesAlta(2, []), []))
    throw new Error("Se rechazó omitir un cargo ambiguo")
  if (!isDeepStrictEqual(restriccionesAlta(2, ["cargo"]), ["Se asignó un aviso sin cuenta inequívoca"]))
    throw new Error("Se aceptó un cargo ambiguo")
})

async function confirmarVentana(otraCuenta?: string) {
  const messages = [
    cargo("jun-1", "2026-06-20T10:00:00Z"),
    cargo("jun-2", "2026-06-25T10:00:00Z"),
    promo("ago", "2026-08-10T10:00:00Z"),
  ]
  const scanned = await scanWith(messages)
  let persisted: EmailConfirmPersistInput | null = null
  await confirmEmailSetup(
    {
      ...repos([link({ id: "link-1", createdAt: CONNECTED_AT })]),
      methods: methodsFake,
      mail: mailWith(messages),
      store: {
        confirmSetup: async (input: EmailConfirmPersistInput) => {
          persisted = input
          return {
            bankId: "bank-1",
            accounts: 1,
            cards: 0,
            movements: input.movements.length,
          }
        },
        listActiveLinks: async () => otraCuenta
          ? [link({ id: "otro", mailboxId: "otro", bankId: "banco", status: "active" })]
          : [],
        listInstruments: async () => ({
          accounts: [{ id: "cuenta", accountType: "checking", externalRef: otraCuenta!, currency: "CLP", cardLast4: null }],
          buckets: [],
        }),
        upsertMovements: async () => ({ createdExternalIds: [], ambiguousExternalIds: [] }),
        updateBucketAmounts: async () => {},
        setAccountBalance: async () => {},
        markBankSynced: async () => {},
        disconnectLink: async () => {},
      },
    } satisfies EmailConnectionDeps,
    "user-1",
    "link-1",
    {
      snapshotAt: new Date("2026-08-14T11:00:00Z"),
      checking: { ref: "87652345", cash: Money.of(50000, "CLP"), overdraft: null },
      cards: [],
    },
    { now: CONNECTED_AT }
  )
  const saved = persisted as EmailConfirmPersistInput | null
  assert.ok(saved)
  assert.equal(scanned.expenseCount, 2)
  return saved.movements
}

test("Al conectar otra cuenta con igual terminación se omiten los cargos que solo traen cuatro dígitos", async () => {
  assert.deepEqual(restriccionesAlta(2, await confirmarVentana("12342345")), [])
})

test("la confirmación importa la misma ventana que mostró el escaneo", async () => {
  const movimientos = await confirmarVentana()
  // Los dos cargos de junio, ni más ni menos: el mismo rango que revisó el usuario.
  assert.equal(movimientos.length, 2)
})

test("el escaneo le pide al proveedor solo los correos del banco, no el mes entero", async () => {
  // Filtrar en memoria significa descargar todo el buzón de ese mes con sus cuerpos para quedarse
  // con un puñado de avisos: en buzones con volumen, eso deja el escaneo colgado.
  const asked: (string[] | undefined)[] = []
  const messages = [cargo("jun", "2026-06-20T10:00:00Z")]
  await scanEmailCandidates(
    {
      ...repos([link({ createdAt: CONNECTED_AT })]),
      mail: {
        ...mailWith(messages),
        listMessagesSince: async (
          _id: string,
          _since: Date,
          _until?: Date,
          senders?: string[]
        ) => {
          asked.push(senders)
          return messages
        },
      },
    },
    "user-1",
    "link-1",
    { now: CONNECTED_AT }
  )
  assert.deepEqual(asked, [BANCOCHILE.senders])
})

// --- Desconexión desde la cuenta (la UI conoce el banco, no el vínculo) ---

const disconnectDeps = (
  links: EmailBankLinkWithMailbox[],
  disconnected: string[]
) => ({
  ...repos(links),
  methods: methodsFake,
  mail: mailWith([]),
  store: {
    confirmSetup: async () => ({
      bankId: "b",
      accounts: 0,
      cards: 0,
      movements: 0,
    }),
    listInstruments: async () => ({ accounts: [], buckets: [] }),
    upsertMovements: async () => ({ createdExternalIds: [], ambiguousExternalIds: [] }),
    updateBucketAmounts: async () => {},
    setAccountBalance: async () => {},
    markBankSynced: async () => {},
    disconnectLink: async (_userId: string, linkId: string) => {
      disconnected.push(linkId)
    },
  },
})

async function desconectarPorBanco(bankId: string) {
  const disconnected: string[] = []
  const links = [
    link({ id: "link-chile", bankId: "bank-chile" }),
    link({ id: "link-mach", bankId: "bank-mach", bankProvider: "machbank" }),
  ]
  await disconnectBankById(disconnectDeps(links, disconnected), "user-1", bankId)
  return disconnected
}

test("desconectar por banco desconecta ese banco y no otro del mismo correo", async () => {
  const disconnected = await desconectarPorBanco("bank-mach")
  assert.deepEqual(disconnected, ["link-mach"])
})

test("Mientras hay una solicitud de borrado no se lee el correo", async () => {
  let lecturas = 0
  const pendiente = link({ id: "link-pausa" })
  const mail = {
    ...mailWith([]),
    listMessagesSince: async () => { lecturas++; return [] },
    runDelta: async () => { lecturas++; return { messages: [], deltaLink: "x" } },
    fetchMessage: async () => { lecturas++; return null },
  }
  const deps = {
    ...disconnectDeps([pendiente], []), mail, isPaused: async () => true,
  } satisfies EmailConnectionDeps
  const resultado = await syncMailbox(deps, pendiente.mailboxId)
  assert.deepEqual(resultado, { imported: 0, created: 0, skipped: 0, discarded: 0 })
  await syncWebhookMessages(deps, pendiente.mailbox, ["aviso"])
  await assert.rejects(pollEmailScan(deps, "user-1", "link-pausa", 5), /Cancela la solicitud/)
  await assert.rejects(syncUserMailboxes(deps, "user-1"), /Cancela la solicitud/)
  assert.equal(lecturas, 0)
})

test("desconectar un banco sin conexión de correo falla explícito", async () => {
  const links = [link({ id: "link-chile", bankId: "bank-chile" })]
  await assert.rejects(
    () => disconnectBankById(disconnectDeps(links, []), "user-1", "bank-ajeno"),
    /conexión de correo/
  )
})

test("WDC-183: el aviso de pago de la línea va a la caja de la corriente (como la cartola), no a la línea", () => {
  const event = {
    kind: "internal_payment",
    source: "pago_linea",
    amount: Money.of(100000, "CLP"),
    date: new Date("2026-11-05T00:00:00Z"),
    receivedAt: new Date("2026-11-05T12:00:00Z"),
    description: "Pago de línea de crédito",
    instrument: { kind: "checking", ref: "1100" },
    paymentTarget: "overdraft",
    cashLeg: null,
    tefId: null,
    externalId: "email:mid:linea",
  } as Parameters<typeof resolveEventTarget>[0]
  const accounts = [
    { id: "acc-1", accountType: "checking", currency: "CLP" as const, externalRef: "009991111100", cardLast4: "1100" },
  ]
  const bucket = (id: string, kind: EmailStoredBucket["kind"]): EmailStoredBucket => ({
    id, accountId: "acc-1", kind, currency: "CLP",
    limitAmount: Money.zero("CLP"), used: Money.zero("CLP"), available: Money.zero("CLP"),
  })
  assert.deepEqual(
    resolveEventTarget(event, accounts, [bucket("b-cash", "cash"), bucket("b-od", "overdraft")]),
    { accountId: "acc-1", bucketId: "b-cash" }
  )
})

test("WDC-183: sin caja en la corriente, el aviso de pago de la línea se omite (no queda un cargo sin bucket)", () => {
  const event = {
    kind: "internal_payment",
    source: "pago_linea",
    amount: Money.of(100000, "CLP"),
    date: new Date("2026-11-05T00:00:00Z"),
    receivedAt: new Date("2026-11-05T12:00:00Z"),
    description: "Pago de línea de crédito",
    instrument: { kind: "checking", ref: "1100" },
    paymentTarget: "overdraft",
    cashLeg: null,
    tefId: null,
    externalId: "email:mid:linea",
  } as Parameters<typeof resolveEventTarget>[0]
  const accounts = [
    { id: "acc-1", accountType: "checking", currency: "CLP" as const, externalRef: "009991111100", cardLast4: "1100" },
  ]
  const od: EmailStoredBucket = {
    id: "b-od", accountId: "acc-1", kind: "overdraft", currency: "CLP",
    limitAmount: Money.zero("CLP"), used: Money.zero("CLP"), available: Money.zero("CLP"),
  }
  assert.equal(resolveEventTarget(event, accounts, [od]), null)
})

test("WDC-183: el pago de la línea es un cargo y baja a la vez la caja y la línea usada (sync y alta)", () => {
  const event = {
    kind: "internal_payment",
    source: "pago_linea",
    amount: Money.of(100000, "CLP"),
    date: new Date("2026-11-05T00:00:00Z"),
    receivedAt: new Date("2026-11-05T12:00:00Z"),
    description: "Pago de línea de crédito",
    instrument: { kind: "checking", ref: "1100" },
    paymentTarget: "overdraft",
    cashLeg: null,
    tefId: null,
    externalId: "email:mid:linea",
  } as Parameters<typeof resolveEventTarget>[0]
  assert.equal(directionOf(event), "debit")
  const clp = (n: number) => Money.of(n, "CLP")
  const cash = { kind: "cash" as const, currency: "CLP" as const, limitAmount: clp(0), used: clp(0), available: clp(200000) }
  const line = { kind: "overdraft" as const, currency: "CLP" as const, limitAmount: clp(500000), used: clp(150000), available: clp(350000) }
  const amounts = (b: { used: Money; available: Money }) => [b.used.toMajor(), b.available.toMajor()]

  const stored = new Map<string, EmailStoredBucket>([
    ["b-cash", { ...cash, id: "b-cash", accountId: "acc-1" }],
    ["b-od", { ...line, id: "b-od", accountId: "acc-1" }],
  ])
  applyEventToStoredBuckets(stored, "acc-1", event)
  assert.deepEqual(amounts(stored.get("b-cash")!), [0, 100000])
  assert.deepEqual(amounts(stored.get("b-od")!), [50000, 450000])

  const projected = new Map<string, EmailBucketDef>([["checking:cash", cash], ["checking:overdraft", line]])
  applyEventToProjection(projected, "checking", event)
  assert.deepEqual(amounts(projected.get("checking:cash")!), [0, 100000])
  assert.deepEqual(amounts(projected.get("checking:overdraft")!), [50000, 450000])
})

test("El mismo traspaso recibido dos veces en un lote descuenta una vez y no avisa un gasto", async () => {
  const cash: EmailStoredBucket = {
    id: "cash",
    accountId: "source",
    kind: "cash",
    currency: "CLP",
    limitAmount: Money.zero("CLP"),
    used: Money.zero("CLP"),
    available: Money.of(20000, "CLP"),
  }
  const captured = {
    seen: new Set<string>(),
    upserted: [],
    byId: new Map([[cash.id, cash]]),
    notified: [],
  }
  const deps: EmailConnectionDeps = syncDepsForCardPayment(
    {
      accounts: [
        {
          id: "source",
          accountType: "checking",
          currency: "CLP",
          externalRef: "12345001",
          cardLast4: "5001",
        },
      ],
      buckets: [cash],
    },
    captured
  )
  const upsert = deps.store.upsertMovements
  deps.store.upsertMovements = async (id, rows) => {
    assert.equal(rows.length, 1)
    assert.equal(rows[0].destination?.accountNumber, "98765432")
    const result = await upsert(id, rows)
    return { ...result, ownExternalIds: result.createdExternalIds }
  }
  const msg: BankEmailMessage = {
    id: "synthetic",
    internetMessageId: "synthetic@example.test",
    receivedAt: new Date("2026-07-15T20:00:00Z"),
    from: "serviciodetransferencias@bancochile.cl",
    subject: "Transferencia a terceros",
    htmlBody:
      "Origen<br>Nº de Cuenta<br>12345001<br>Destino<br>Nº de Cuenta<br>98765432<br>Banco<br>MACHBANK<br>Monto<br>$12.500",
  }
  const result = await syncMailbox(deps, "mbx-1", { messages: [msg, msg] })
  assert.equal(result.created, 1)
  assert.equal(cash.available.toMajor(), 7500)
  assert.deepEqual(captured.notified, [])
})

test("Un traspaso posterior a una compra no borra el uso previo de la línea", async () => {
  const cash: EmailStoredBucket = {
    id: "cash",
    accountId: "to",
    kind: "cash",
    currency: "CLP",
    limitAmount: Money.zero("CLP"),
    used: Money.zero("CLP"),
    available: Money.zero("CLP"),
  }
  const line: EmailStoredBucket = {
    ...cash,
    id: "line",
    kind: "overdraft",
    limitAmount: Money.of(5000, "CLP"),
    available: Money.of(5000, "CLP"),
  }
  const source = {
    ...cash,
    id: "origin",
    accountId: "from",
    available: Money.of(20000, "CLP"),
  }
  const buckets = [cash, line, source]
  const deps: EmailConnectionDeps = syncDepsForCardPayment(
    {
      accounts: [
        {
          id: "from",
          accountType: "checking",
          currency: "CLP",
          externalRef: "12345001",
          cardLast4: "5001",
        },
        {
          id: "to",
          accountType: "checking",
          currency: "CLP",
          externalRef: "98762345",
          cardLast4: "2345",
        },
      ],
      buckets,
    },
    {
      seen: new Set(),
      upserted: [],
      byId: new Map(buckets.map((b) => [b.id, b])),
    }
  )
  const upsert = deps.store.upsertMovements
  deps.store.upsertMovements = async (id, rows) => {
    const own = rows.filter((row) => row.destination)
    for (const row of own) cash.available = cash.available.add(row.amount)
    return {
      ...(await upsert(id, rows)),
      ownExternalIds: own.map((row) => row.externalId),
    }
  }
  const transfer: BankEmailMessage = {
    id: "a",
    internetMessageId: "a@example.test",
    receivedAt: new Date("2026-07-15T20:00:00Z"),
    from: "serviciodetransferencias@bancochile.cl",
    subject: "Transferencia a terceros",
    htmlBody:
      "Origen<br>Nº de Cuenta<br>12345001<br>Destino<br>Nº de Cuenta<br>98762345<br>Banco<br>Banco de Chile<br>Monto<br>$12.500",
  }
  const purchase: BankEmailMessage = {
    id: "b",
    internetMessageId: "b@example.test",
    receivedAt: new Date("2026-07-15T19:00:00Z"),
    from: "enviodigital@bancochile.cl",
    subject: "Cargo en Cuenta",
    htmlBody: "Cargo por $ 1.000 asociado a COMPRA. Cuenta terminada en 2345.",
  }
  const result = await syncMailbox(deps, "mbx-1", {
    messages: [transfer, purchase],
  })
  assert.equal(result.created, 2)
  assert.equal(cash.available.toMajor(), 12500)
  assert.equal(line.used.toMajor(), 1000)
  assert.equal(source.available.toMajor(), 7500)
})
