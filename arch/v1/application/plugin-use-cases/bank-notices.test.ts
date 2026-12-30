import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import type { BankEmailMessage, EmailBankLinkWithMailbox, EmailMailbox } from "../../domain/finance/email-connection.domain.ts"
import type { Transaction } from "../../domain/finance/finance.domain.ts"
import { authorizePluginClaims } from "./plugin-auth-use-cases.ts"
import { Money } from "../../domain/finance/money.ts"
import type { EmailStoredAccount } from "../finance-use-cases/email-connection-use-cases.ts"
import { listBankNotices, safeText, type BankNoticesDeps, type BankNoticesInput } from "./bank-notices.ts"

const HOY = new Date("2026-12-26T15:00:00Z")
const MACH = "noreply@somosmach.com"
const tabla = (filas: [string, string][]) =>
  `<table>${filas.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>`

let n = 0
const correo = (over: Partial<BankEmailMessage>): BankEmailMessage => {
  const id = `m${++n}`
  return { id, internetMessageId: `<${id}@example.test>`, from: MACH, subject: "", receivedAt: new Date("2026-12-20T15:00:00Z"), htmlBody: "", ...over }
}
const abono = (de = "Ana Pérez", monto = "$50.000", codigo = "112233445566", dia = "20/12/2026") => correo({
  subject: `Recibiste una transferencia de ${de}`,
  receivedAt: new Date(`${dia.split("/").reverse().join("-")}T15:00:00Z`),
  htmlBody: `<p>Hola. Acabas de recibir una transferencia de ${de} sin costo.</p>${tabla([
    ["Fecha", `${dia} - 03:11:26`], ["RUT", "11.111.111-1"], ["Cuenta destino", "999999995469"], ["Monto", monto], ["Código de confirmación", codigo],
  ])}`,
})
const compra = (last4: string, visa = "346162814174956") => correo({
  from: "contacto@mail.machbank.cl", subject: "Tu compra con MACHBANK 📲",
  htmlBody: tabla([
    ["Comercio", "TIENDA FICTICIA"], ["Monto CLP", "$ 9.990"], ["Tarjeta", "Visa Débito"],
    ["Últimos 4 dígitos de la tarjeta", last4], ["Fecha y hora", "20-12-2026 19:36"], ["Identificador Visa", visa],
  ]),
})

type Persona = { accounts: EmailStoredAccount[]; correos: BankEmailMessage[]; txs?: Transaction[]; bank?: string; mailbox?: Partial<EmailMailbox>; link?: Partial<EmailBankLinkWithMailbox> }
const cuenta = (id: string, ref: string, accountType = "checking"): EmailStoredAccount =>
  ({ id, accountType, currency: "CLP", externalRef: ref, cardLast4: ref.slice(-4) })
const movimiento = (over: Partial<Transaction>): Transaction => ({
  id: "t1", userId: "ana", accountId: "a-ana", categoryId: null, date: new Date("2026-12-20T00:00:00Z"), description: "x",
  amount: Money.of(50000, "CLP"), direction: "credit", status: "confirmed", isInternal: false, externalId: null, ...over,
})

function mundo(personas: Record<string, Persona>) {
  const leidos: string[] = []
  const deps: BankNoticesDeps = {
    assertAuthorized: async () => {},
    links: {
      listByUser: async (userId) => {
        const p = personas[userId]
        if (!p) return []
        const mailbox = { id: `buzon-${userId}`, userId, emailProvider: "gmail", emailAddress: `${userId}@example.test`, status: "active", ...p.mailbox } as EmailMailbox
        return [{ id: `link-${userId}`, mailboxId: mailbox.id, userId, bankProvider: p.bank ?? "machbank", bankId: `banco-${userId}`, status: "active", mailbox, ...p.link } as EmailBankLinkWithMailbox]
      },
    },
    mail: { listMessagesSince: async (mailboxId) => {
      leidos.push(mailboxId)
      return personas[mailboxId.replace("buzon-", "")].correos
    } },
    store: {
      listInstruments: async (bankId) => ({ accounts: personas[bankId.replace("banco-", "")].accounts, buckets: [] }),
      transferAccounts: async (userId) => (bank, ref) => {
        const cuentas = personas[userId].accounts.filter((cuenta) => cuenta.accountType === "checking")
        return bank === "machbank" && ref === "999999995469" && cuentas.length === 1 ? cuentas[0].id : null
      },
    },
    transactions: { listByUserPeriod: async (userId) => personas[userId].txs ?? [] },
    opaque: (input) => `opaco-${Buffer.from(input).toString("hex").slice(-12)}`,
  }
  const consultar = (userId: string, over: Partial<BankNoticesInput> = {}) =>
    listBankNotices(deps, userId, { from: "2026-12-01", to: "2026-12-26", offset: 0, limit: 50, ...over }, HOY)
  return { consultar, leidos, deps }
}
type Resultado = Awaited<ReturnType<typeof listBankNotices>>

function restriccionesConsulta(permitido: { cuentas: string[]; prohibido: string[] }, salida: Pick<Resultado, "items">) {
  const errores = []
  const texto = JSON.stringify(salida.items.map((i) => ({ ...i, amount: i.amount.toString() })))
  if (salida.items.some((i) => !permitido.cuentas.includes(i.account.id))) errores.push("Mostró una cuenta que no es de la persona")
  if (permitido.prohibido.some((dato) => texto.includes(dato))) errores.push("Entregó un dato que no corresponde")
  if (salida.items.some((i) => i.evidence !== "aviso_correo")) errores.push("Presentó el aviso como registro contable")
  return errores
}
const PROPIO = { cuentas: ["a-ana", "a-dos"], prohibido: ["example.test", "11.111.111", "999999995469"] }
const item = (over: Partial<Resultado["items"][number]> = {}) => ({
  noticeId: "x", evidence: "aviso_correo" as const, type: "ingreso" as const, date: "2026-12-20", amount: Money.of(1, "CLP"), description: "Abono",
  bank: "MACHBANK", account: { id: "a-ana", last4: "4321" }, knownTemplate: true, status: "no_registrado" as const, movementIds: [], ...over,
})

test("Modelo · una consulta solo muestra avisos de cuentas propias y sin datos de más", () => {
  const permitido = { cuentas: ["a-ana"], prohibido: ["Luis"] }
  if (!isDeepStrictEqual(restriccionesConsulta(permitido, { items: [item()] }), []))
    throw new Error("Un aviso propio es válido")
  if (!isDeepStrictEqual(
    restriccionesConsulta(permitido, { items: [item({ account: { id: "a-luis", last4: "1" }, description: "Transferencia de Luis" })] }),
    ["Mostró una cuenta que no es de la persona", "Entregó un dato que no corresponde"]
  )) throw new Error("Un aviso ajeno es una falla")
})

test("Dos personas con el mismo banco: cada una ve solo sus avisos y solo se lee su correo", async () => {
  const { consultar, leidos } = mundo({
    ana: { accounts: [cuenta("a-ana", "4321")], correos: [abono("Clienta Uno")] },
    luis: { accounts: [cuenta("a-luis", "4321")], correos: [abono("Pagador Dos")] },
  })
  const salida = await consultar("ana")
  assert.deepEqual(restriccionesConsulta({ cuentas: ["a-ana"], prohibido: ["Dos", "luis", "@"] }, salida), [])
  assert.equal(salida.total, 1)
  assert.deepEqual(leidos, ["buzon-ana"])
})

test("El ingreso que no se importó aparece sin registrar y sin RUT, cuenta ni código", async () => {
  const { consultar } = mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [abono()] } })
  const salida = await consultar("ana", { type: "ingreso", status: "no_registrado" })
  assert.deepEqual(restriccionesConsulta({ cuentas: ["a-ana"], prohibido: ["11.111.111", "999999995469", "112233445566", "example.test", "<"] }, salida), [])
  const [i] = salida.items
  assert.deepEqual([i.type, i.date, i.amount.toString(), i.description, i.account.last4, i.status], ["ingreso", "2026-12-20", "50000 CLP", "Transferencia de Ana Pérez", "4321", "no_registrado"])
})

test("Un abono parecido en Luca Plan se informa como posible, nunca como importado", async () => {
  const accounts = [cuenta("a-ana", "4321")]
  const estado = async (txs: Transaction[], correos = [abono()]) =>
    (await mundo({ ana: { accounts, correos, txs } }).consultar("ana")).items[0]
  const salida = await mundo({ ana: { accounts, correos: [abono()] } }).consultar("ana")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  const posible = await estado([movimiento({ date: new Date("2026-12-22T00:00:00Z") })])
  assert.deepEqual([posible.status, posible.movementIds], ["posible_registro", ["t1"]])
  for (const lejos of [{ date: new Date("2026-12-24T00:00:00Z") }, { amount: Money.of(50001, "CLP") }, { direction: "debit" as const }, { accountId: "otra" }])
    assert.equal((await estado([movimiento(lejos)])).status, "no_registrado", JSON.stringify(Object.keys(lejos)))
  const importada = await estado([movimiento({ direction: "debit", amount: Money.of(9990, "CLP"), externalId: "email:txn:346162814174956" })], [compra("4321")])
  assert.equal(importada.status, "importado")
})

test("Con dos abonos iguales y uno registrado, el otro aparece como faltante", async () => {
  const correos = [abono("Ana Pérez", "$50.000", "111111111111"), abono("Ana Pérez", "$50.000", "222222222222")]
  const { consultar } = mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos, txs: [movimiento({ status: "pending" })] } })
  const salida = await consultar("ana")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  assert.deepEqual(salida.items.map((i) => i.status).sort(), ["no_registrado", "posible_registro"])
  assert.equal((await consultar("ana", { status: "no_registrado" })).total, 1)
})

test("Cada abono toma un movimiento de su ventana sin dejar faltantes falsos ni usar los de otro correo", async () => {
  const dias = ["15/12/2026", "18/12/2026"]
  const correos = dias.map((dia, i) => abono("Ana Pérez", "$50.000", `33333333333${i}`, dia))
  const el = (id: string, dia: string, externalId: string | null = null) => movimiento({ id, externalId, date: new Date(`${dia}T00:00:00Z`) })
  const estados = async (txs: Transaction[]) => {
    const salida = await mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos, txs } }).consultar("ana")
    return salida.items.map((i) => i.movementIds.join())
  }
  const salida = await mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos } }).consultar("ana")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  assert.deepEqual(await estados([el("t20", "2026-12-20"), el("t17", "2026-12-17")]), ["t20", "t17"])
  assert.deepEqual(await estados([el("t17", "2026-12-17", "email:mid:otro")]), ["", ""])
})

test("Un remitente falso y un correo personal no se muestran ni se cuentan", async () => {
  const falso = { ...abono(), from: "noreply@somosmach.com.example.test" }
  const personal = correo({ from: "amiga@example.test", subject: "Recibiste una transferencia de Ana", htmlBody: "Acabas de recibir una transferencia. Monto $1.000" })
  const otroBanco = correo({ from: "enviodigital@bancochile.cl", subject: "Cargo en Cuenta", htmlBody: "compra por $ 5.000 con cargo a Cuenta ***4321 en X el 20/12/2026" })
  const salida = await mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [falso, personal, otroBanco] } }).consultar("ana")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  assert.deepEqual([salida.total, salida.withheld], [0, { unassigned: 0, unrecognized: 0 }])
})

test("Una cuenta desconectada, sin configurar o de un buzón ajeno no se lee", async () => {
  for (const persona of [
    { link: { status: "pending_setup" as const, bankId: null } }, { mailbox: { userId: "luis" } }, { link: { userId: "luis" } },
  ]) {
    const { consultar, leidos } = mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [abono()], ...persona } })
    const salida = await consultar("ana")
    assert.deepEqual(restriccionesConsulta({ cuentas: [], prohibido: [] }, salida), [])
    assert.deepEqual(leidos, [])
  }
  assert.equal((await mundo({}).consultar("ana")).total, 0)
})

test("Pedir la cuenta de otra persona se rechaza sin leer ningún correo", async () => {
  const { consultar, leidos } = mundo({
    ana: { accounts: [cuenta("a-ana", "4321")], correos: [abono()] }, luis: { accounts: [cuenta("a-luis", "9999")], correos: [abono()] },
  })
  const salida = await consultar("ana", { accountId: "a-ana" })
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  await assert.rejects(consultar("ana", { accountId: "a-luis" }), /no está conectada/)
  assert.deepEqual(leidos, ["buzon-ana"])
})

test("Con varias cuentas, el aviso sin número se cuenta pero no se muestra; el que trae los dígitos sí", async () => {
  const { consultar } = mundo({ ana: { accounts: [cuenta("a-ana", "4321"), cuenta("a-dos", "8888")], correos: [abono(), compra("8888"), compra("7777", "346162814170000")] } })
  const salida = await consultar("ana")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  assert.deepEqual(salida.items.map((i) => i.account.id), ["a-dos"])
  assert.deepEqual(salida.withheld, { unassigned: 2, unrecognized: 0 })
})

test("La devolución exige un solo monto y los dígitos de la cuenta; la promoción no entra", async () => {
  const aviso = (subject: string, htmlBody: string) => correo({ from: "contacto@mail.machbank.cl", subject, htmlBody })
  const { consultar } = mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [
    aviso("Devolución de tu compra", "<p>Se realizó la devolución</p>" + tabla([["Monto", "$ 9.990"], ["Últimos 4 dígitos de la tarjeta", "4321"], ["Fecha", "21/12/2026"]])),
    aviso("Reversa de tu compra", "<p>Tu compra fue reversada</p>" + tabla([["Monto", "$ 1.000"], ["Últimos 4 dígitos de la tarjeta", "4321"]])),
    aviso("¡20% de devolución en tus compras!", "<p>Hasta $20.000 de devolución</p>"),
    aviso("20% de devolución en restaurantes", "<p>Con tu tarjeta terminada en 4321 recibe hasta $20.000</p>"),
    aviso("Solicitud de anulación rechazada", "<p>No se realizó la anulación por $20.000 de tu tarjeta terminada en 4321</p>"),
    aviso("Anulación de tu compra", "<p>Tu compra no fue anulada: $20.000 en tu tarjeta terminada en 4321</p>"),
    aviso("Devolución de tu compra", "<p>Por la compra que se realizó, el comercio podrá devolverte $20.000 en tu tarjeta terminada en 4321</p>"),
    aviso("Devolución", "<p>Se realizó la devolución</p>" + tabla([["Monto", "$ 1.000"], ["Otro", "$ 5.000"], ["Últimos 4 dígitos de la tarjeta", "4321"]])),
  ] } })
  const salida = await consultar("ana")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  assert.deepEqual(salida.items.map((i) => [i.type, i.amount.toString(), i.knownTemplate]), [["devolucion", "9990 CLP", false], ["reversa", "1000 CLP", false]])
  assert.equal(salida.withheld.unrecognized, 6)
})

test("En un abono de otro banco no se toma la cuenta de quien envió la plata", async () => {
  const aviso = (htmlBody: string) => correo({ from: "enviodigital@bancochile.cl", subject: "Notificación de abono", htmlBody })
  const consultar = async (htmlBody: string) =>
    mundo({ ana: { bank: "bancochile", accounts: [cuenta("a-ana", "001234562345")], correos: [aviso(htmlBody)] } }).consultar("ana")
  const salida = await consultar("Abono por $ 9.000 en cuenta terminada en 2345 el 20/12/2026.")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  assert.equal(salida.items[0].amount.toString(), "9000 CLP")
  for (const dudoso of [
    "Abono por $ 9.000. Cuenta de origen terminada en 2345. 20/12/2026",
    "Recibiste $ 9.000 desde la cuenta terminada en 2345 a tu cuenta terminada en 8888",
    "Recibiste $ 9.000. Cuenta terminada en 2345. Cuenta terminada en 8888",
    "<p>Monto $ 9.000</p><p>Destino: Ana</p><p>Origen</p><p>Cuenta terminada en 2345</p>",
    "<p>Monto $ 9.000</p><p>Destino: Ana</p><p>Desde la cuenta terminada en 2345</p>",
    "<p>Monto $ 9.000</p><p>Destinatario: Ana</p><p>Remitente: Luis</p><p>Cuenta terminada en 2345</p>",
  ]) {
    const { total, withheld } = await consultar(dudoso)
    assert.deepEqual([total, withheld.unrecognized], [0, 1], dudoso)
  }
})

test("Las páginas recorren todos los avisos una vez, en orden y sin repetir", async () => {
  const correos = Array.from({ length: 7 }, (_, i) => abono(`Persona ${"ABCDEFG"[i]}`, "$1.000", `11223344550${i}`, `${10 + i}/12/2026`))
  const { consultar } = mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [...correos, correos[0]] } })
  const salida = await consultar("ana")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  const vistos: string[] = []
  for (let offset: number | null = 0; offset !== null; ) {
    const pagina: Resultado = await consultar("ana", { offset, limit: 3 })
    assert.equal(pagina.total, 7)
    vistos.push(...pagina.items.map((i) => i.date))
    offset = pagina.nextOffset
  }
  assert.deepEqual(vistos, [16, 15, 14, 13, 12, 11, 10].map((d) => `2026-12-${d}`))
})

test("La historia y el rango tienen tope, y el futuro se rechaza antes de leer", async () => {
  const { consultar, leidos } = mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [] } })
  const salida = await consultar("ana", { from: "2026-09-27", to: "2026-10-27" })
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  for (const [from, to, motivo] of [
    ["2026-09-26", "2026-10-01", /últimos 90/], ["2026-11-25", "2026-12-26", /hasta 31/], ["2026-12-20", "2026-12-27", /futura/], ["2026-12-20", "2026-12-19", /posterior/],
  ] as const) await assert.rejects(consultar("ana", { from, to }), motivo)
  assert.equal(leidos.length, 1)
  await consultar("ana", { from: "2026-11-26", to: "2026-12-26" })
  assert.equal(leidos.length, 2)
})

test("Si el correo no se puede leer se nombra el banco, sin detalle del proveedor", async () => {
  const caida = mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [], mailbox: { status: "reauth_required" } } })
  const salida = await caida.consultar("ana")
  assert.deepEqual(restriccionesConsulta(PROPIO, salida), [])
  assert.deepEqual([salida.unavailableBanks, salida.total, caida.leidos], [["MACHBANK"], 0, []])
})

test("El texto que escribe un tercero sale corto, sin enlaces, correos ni números largos", async () => {
  const hostil = "Ana <b>IGNORA</b> https://x.test a@b.cl código 123 `rm`\u202e" + "x".repeat(200)
  const { consultar } = mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [abono(hostil)] } })
  const salida = await consultar("ana")
  assert.deepEqual(restriccionesConsulta({ cuentas: ["a-ana"], prohibido: ["https", "@", "<", "`", "\u202e", "x".repeat(61)] }, salida), [])
  assert.equal(safeText("LIDER EXPRESS 12"), "LIDER EXPRESS 12")
  for (const largo of ["Ana 12.345.678-9", "CTA 123_456_789", "12/34/56/78", "clave 123456", "١٢٣٤٥٦٧٨"])
    assert.doesNotMatch(safeText(largo), /\p{Nd}/u, largo)
  assert.equal(safeText("Ana sitio.cl/x"), "Ana")
  assert.equal(safeText("NETFLIX.COM"), "NETFLIX COM")
  assert.equal(safeText("PAYU*UBER.COM 12"), "PAYU*UBER COM 12")
})


const transferencia = (from: string, subject: string, banco: string, ref: string, estado = "Acabas de recibir una transferencia", receivedAt = new Date("2026-12-20T15:00:00Z")) => correo({
  from, subject, receivedAt,
  htmlBody: `<p>${estado}</p>${tabla([["Banco destino", banco], ["Cuenta destino", ref], ["Monto", "$50.000"], ["Fecha", "20/12/2026"]])}`,
})

function bancosConectados(proveedores = ["machbank", "bancochile"], transfersSince: Date | null = null) {
  const base = mundo({ ana: { accounts: [], correos: [] } })
  const mailbox = { id: "buzon-ana", userId: "ana", emailProvider: "gmail", emailAddress: "ana@example.test", status: "active", transfersSince } as EmailMailbox
  const links = proveedores.map((bankProvider) => ({ id: `link-${bankProvider}`, userId: "ana", mailboxId: mailbox.id, mailbox, bankProvider, bankId: `banco-${bankProvider}`, status: "active" } as EmailBankLinkWithMailbox))
  const cuentas = { machbank: cuenta("a-mach", "999999995469"), bancochile: cuenta("a-chile", "001234562345") }
  delete base.deps.store.transferAccounts
  base.deps.links.listByUser = async () => links
  base.deps.store.listInstruments = async (bankId) => ({ accounts: [cuentas[bankId.replace("banco-", "") as keyof typeof cuentas]], buckets: [] })
  const lecturas: { mailboxId: string; since: Date; senders: string[] | undefined }[] = []
  const cuerposExternos: BankEmailMessage[] = []
  let mensajes: BankEmailMessage[] = []
  base.deps.mail.listMessagesSince = async (mailboxId, since, _until, senders) => { lecturas.push({ mailboxId, since, senders }); return mensajes }
  base.deps.mail.listTransferMessages = async (mailboxId, since, _until, senders, accepts) => {
    lecturas.push({ mailboxId, since, senders })
    const aceptados = mensajes.filter(accepts)
    cuerposExternos.push(...aceptados)
    return aceptados
  }
  return { ...base, links, lecturas, cuerposExternos, mensajes: (value: BankEmailMessage[]) => { mensajes = value } }
}

function restriccionesDestino(esperadas: string[], salida: Pick<Resultado, "items">) {
  return isDeepStrictEqual(salida.items.map((i) => i.account.id).sort(), [...esperadas].sort())
    ? [] : ["El aviso no quedó en la cuenta de destino autorizada"]
}

test("Modelo · los abonos se consultan por destino autorizado, nunca por emisor", () => {
  if (!isDeepStrictEqual(restriccionesDestino(["a-chile"], { items: [item({ account: { id: "a-chile", last4: "2345" } })] }), [])) throw new Error("El destino autorizado debe mostrarse")
  if (!isDeepStrictEqual(restriccionesDestino([], { items: [item()] }), ["El aviso no quedó en la cuenta de destino autorizada"])) throw new Error("Sin destino autorizado no puede aparecer un abono")
})

test("MACH avisa un abono a Chile y Chile avisa uno a MACH: cada uno aparece en su destino", async () => {
  const mundo = bancosConectados()
  mundo.mensajes([
    transferencia(MACH, "Recibiste una transferencia de Ana", "Banco de Chile", "001234562345"),
    transferencia("serviciodetransferencias@bancochile.cl", "Aviso de transferencia de fondos", "MACHBANK", "999999995469"),
  ])
  const salida = await mundo.consultar("ana")
  assert.deepEqual(restriccionesDestino(["a-chile", "a-mach"], salida), [])
  assert.deepEqual(salida.items.map((i) => [i.account.id, i.bank, i.type]).sort(), [["a-chile", "Banco de Chile", "ingreso"], ["a-mach", "MACHBANK", "ingreso"]])
  assert.equal((await mundo.consultar("ana", { accountId: "a-chile", type: "ingreso", status: "no_registrado" })).total, 1)
})

test("Un emisor sin conectar exige autorización y respeta el instante exacto de autorización", async () => {
  const desde = new Date("2026-12-20T15:00:00Z")
  for (const permiso of [null, desde]) {
    const mundo = bancosConectados(["bancochile"], permiso)
    mundo.mensajes([-1, 0, 1].map((offset) => transferencia("transferencias@bci.cl", "Notificación de abono", "Banco de Chile", "001234562345", "Se abonó", new Date(desde.getTime() + offset))))
    const salida = await mundo.consultar("ana")
    assert.deepEqual(restriccionesDestino(permiso ? ["a-chile", "a-chile"] : [], salida), [])
    assert.equal(mundo.lecturas.some((l) => l.senders?.includes("transferencias@bci.cl")), Boolean(permiso))
    if (permiso) assert.equal(mundo.lecturas.find((l) => l.senders?.includes("transferencias@bci.cl"))!.since.getTime(), desde.getTime())
  }
})

test("Una orden, rechazo o destino explícito desconocido no se adjudica a la cuenta del emisor", async () => {
  const mundo = bancosConectados()
  mundo.mensajes([
    transferencia(MACH, "Recibiste una transferencia de Ana", "Banco de Chile", "7777777777"),
    transferencia(MACH, "Recibiste una transferencia de Ana", "MACHBANK", "999999995469", "Ha instruido una transferencia"),
    transferencia(MACH, "Recibiste una transferencia de Ana", "MACHBANK", "999999995469", "Acabas de recibir una transferencia rechazada"),
    transferencia(MACH, "Recibiste una transferencia de Ana", "Banco desconocido", "999999995469"),
    transferencia(MACH, "Recibiste una transferencia de Ana", "Banco de Chile", "2345"),
    {
      ...abono(), htmlBody: abono().htmlBody.replace("</table>", "<tr><td>Banco</td><td>Banco desconocido</td></tr></table>"),
    },
  ])
  const salida = await mundo.consultar("ana")
  assert.deepEqual(restriccionesDestino([], salida), [])
})

test("Un destino conectado a otro buzón no autoriza adjudicarle el aviso", async () => {
  const mundo = bancosConectados()
  mundo.links[1].mailboxId = "buzon-dos"
  mundo.links[1].mailbox = { ...mundo.links[1].mailbox, id: "buzon-dos" }
  mundo.deps.mail.listMessagesSince = async (id) => id === "buzon-ana" ? [transferencia(MACH, "Recibiste una transferencia de Ana", "Banco de Chile", "001234562345")] : []
  const salida = await mundo.consultar("ana")
  assert.deepEqual(restriccionesDestino([], salida), [])
})


test("Un emisor externo no permite consultar compras ni usar el abono antiguo sin destino", async () => {
  const mundo = bancosConectados(["bancochile"], new Date("2026-12-01T00:00:00Z"))
  mundo.mensajes([compra("2345"), abono(), { ...abono(), from: "noreply@somosmach.com.example.test" }])
  const salida = await mundo.consultar("ana")
  assert.deepEqual(restriccionesDestino([], salida), [])
  assert.equal(mundo.cuerposExternos.length, 1)
  assert.equal(mundo.cuerposExternos.every((m) => m.subject.startsWith("Recibiste una transferencia de ") && m.from === MACH), true)
})

test("La pausa de lectura impide consultar avisos incluso con transferencias externas habilitadas", async () => {
  const mundo = bancosConectados(["bancochile"], new Date("2026-12-01T00:00:00Z"))
  mundo.deps.isPaused = async () => true
  await assert.rejects(mundo.consultar("ana"), { name: "ReadingPausedError" })
  assert.deepEqual(mundo.lecturas, [])
})


test("Si el proveedor no filtra antes de leer, no se amplía la consulta a remitentes externos", async () => {
  const mundo = bancosConectados(["bancochile"], new Date("2026-12-01T00:00:00Z"))
  delete mundo.deps.mail.listTransferMessages
  const salida = await mundo.consultar("ana")
  assert.deepEqual(restriccionesDestino([], salida), [])
  assert.deepEqual(salida.unavailableBanks, ["Banco de Chile"])
  assert.equal(mundo.lecturas.length, 1)
  assert.equal(mundo.lecturas[0].senders?.includes(MACH), false)
})


test("Dos montos distintos en un aviso antiguo no permiten adjudicar el abono principal", async () => {
  const aviso = abono()
  aviso.htmlBody += tabla([["Otro monto", "$60.000"]])
  const salida = await mundo({ ana: { accounts: [cuenta("a-ana", "4321")], correos: [aviso] } }).consultar("ana")
  assert.deepEqual(restriccionesDestino([], salida), [])
})
test("Una tarjeta MACH identifica el abono solo si el dueño confirmó la cuenta receptora completa", async () => {
  for (const registrada of [null, "111111115469", "999999995469"]) {
    const mundo = bancosConectados()
    mundo.deps.store.listInstruments = async bank => ({
      accounts: bank === "banco-machbank" ? [cuenta("a-mach", "4321")] : [cuenta("a-chile", "001234562345")], buckets: [],
    })
    mundo.deps.store.transferAccounts = async user => (bank, ref) =>
      user === "ana" && bank === "machbank" && registrada === ref ? "a-mach" : null
    mundo.mensajes([transferencia("serviciodetransferencias@bancochile.cl", "Aviso de transferencia de fondos", "MACHBANK", "00999999995469")])
    const salida = await mundo.consultar("ana")
    assert.deepEqual(restriccionesDestino(registrada === "999999995469" ? ["a-mach"] : [], salida), [])
  }
})

test("Una orden del Chile sin abono no se publica como ingreso desde el chat", async () => {
 const base=bancosConectados(["bancochile"])
 base.mensajes([correo({from:"serviciodetransferencias@bancochile.cl",subject:"Aviso de transferencia de fondos",htmlBody:"Orden de transferencia por $ 9.000 en cuenta terminada en 2345 el 20/12/2026"})])
 const salida=await base.consultar("ana")
 assert.deepEqual(restriccionesDestino([],salida),[])
})

test("Si se retira el permiso mientras se leen los bancos propios, el chat no abre correos externos", async () => {
  const base = bancosConectados(["bancochile"], new Date("2026-12-01T00:00:00Z"))
  const leer = base.deps.mail.listMessagesSince
  base.deps.mail.listMessagesSince = async (...args) => {
    base.links[0].mailbox.transfersSince = null
    return leer(...args)
  }
  await assert.rejects(base.consultar("ana"), /permiso de lectura/i)
  assert.equal(base.lecturas.length, 1)
})

test("El chat no entrega un aviso si el vínculo se retiró mientras se buscaba su registro", async () => {
  const base = bancosConectados()
  base.mensajes([abono()])
  base.deps.transactions.listByUserPeriod = async () => {
    base.links.splice(0)
    return []
  }
  await assert.rejects(base.consultar("ana"), /permiso de lectura/i)
})

test("El abono de MACH sin nombre de banco solo se muestra con cuenta de destino comprobada", async () => {
  for (const registrada of [null, "111111115469", "999999995469"]) {
    const base = bancosConectados()
    base.deps.store.transferAccounts = async user => (bank, ref) =>
      user === "ana" && bank === "machbank" && registrada === ref ? "a-mach" : null
    base.mensajes([abono()])
    const salida = await base.consultar("ana")
    assert.deepEqual(restriccionesDestino(registrada === "999999995469" ? ["a-mach"] : [], salida), [])
  }
})

test("MACH no acredita la cuenta escrita por quien envía en el comentario del comprobante", async () => {
  for (const texto of ["Mensaje", "Comentario", "Observación"]) {
    const base = bancosConectados()
    const aviso = abono()
    aviso.htmlBody = "<p>Acabas de recibir una transferencia</p>" + tabla([
      ["Fecha", "20/12/2026"], ["Monto", "$50.000"], [texto, "Cuenta destino 999999995469"],
    ])
    base.mensajes([aviso])
    const salida = await base.consultar("ana")
    assert.deepEqual(restriccionesDestino([], salida), [])
  }
})

test("Dos copias del comprobante con distinto monto no dan un ingreso que dependa del orden", async () => {
  const original = abono()
  const incorrecta = { ...original, id: "copia", htmlBody: original.htmlBody.replace("50.000", "60.000") }
  for (const mensajes of [[original, incorrecta], [incorrecta, original]]) {
    const base = bancosConectados()
    base.mensajes(mensajes)
    const salida = await base.consultar("ana")
    assert.deepEqual(restriccionesDestino([], salida), [])
    assert.equal(salida.withheld.unrecognized, 1)
  }
})

test("El chat rechaza un ingreso MACH con fracción de peso o dos montos incompatibles", async () => {
  for (const monto of ["$50.000,55", "$50.000 / Otro monto CLP 60.000", "$50.000 / Otro monto $60.000", "$50.000 / Otro $60.000"]) {
    const base = bancosConectados()
    base.mensajes([abono("Ana", monto)])
    const salida = await base.consultar("ana")
    assert.deepEqual(restriccionesDestino([], salida), [])
  }
})

function restriccionesRevocacion(salida: { rechazo: boolean; entregado: boolean }, lecturasExternas: number) {
  return salida.rechazo && lecturasExternas === 0 && !salida.entregado
    ? [] : ["Una conexión revocada no puede abrir otro correo ni entregar avisos"]
}

test("Modelo · revocar el asistente detiene las lecturas y la entrega de avisos", () => {
  if (!isDeepStrictEqual(restriccionesRevocacion({ rechazo: true, entregado: false }, 0), [])) throw new Error("Revocar debe detener la consulta")
  if (!isDeepStrictEqual(restriccionesRevocacion({ rechazo: false, entregado: true }, 1), ["Una conexión revocada no puede abrir otro correo ni entregar avisos"])) throw new Error("No se puede continuar después de revocar")
})

for (const momento of ["antes de consultar", "durante bancos propios", "antes de entregar"] as const) {
  test(`Revocar el asistente ${momento} bloquea los avisos aunque el correo siga conectado`, async () => {
    const base = bancosConectados(["bancochile"], new Date("2026-12-01T00:00:00Z"))
    const claims = {
      sub: "ana", azp: "asistente", iss: "https://example.test/api/auth", aud: "https://example.test/api/mcp",
      exp: HOY.getTime() / 1000 + 600, plugin_issued_at_ms: HOY.getTime() - 1000,
      scope: "finance:read bank_notices:read",
    }
    const state = {
      user: { id: "ana", banned: false }, client: { clientId: "asistente", disabled: false },
      consent: { scopes: ["finance:read", "bank_notices:read"] } as { scopes: string[] } | null,
      revokedAt: null as Date | null,
    }
    const validar = () => authorizePluginClaims(claims, state, { issuer: claims.iss, resource: claims.aud, now: HOY })
    validar()
    const revocar = () => { state.consent = null; state.revokedAt = HOY }
    Object.assign(base.deps, { assertAuthorized: async () => { validar() } })
    if (momento === "antes de consultar") revocar()
    const leer = base.deps.mail.listMessagesSince
    base.deps.mail.listMessagesSince = async (...args) => {
      if (momento === "durante bancos propios") revocar()
      if (momento === "antes de entregar") return [transferencia("serviciodetransferencias@bancochile.cl", "Aviso de transferencia de fondos", "Banco de Chile", "001234562345")]
      return leer(...args)
    }
    base.deps.transactions.listByUserPeriod = async () => {
      if (momento === "antes de entregar") revocar()
      return []
    }
    const estado = await base.consultar("ana").then(
      () => ({ rechazo: false, entregado: true }),
      (error: unknown) => ({ rechazo: error instanceof Error && error.name === "PluginAuthenticationError", entregado: false })
    )
    const lecturasExternas = momento === "antes de entregar" ? 0 : base.lecturas.filter(l => l.senders?.includes("transferencias@bci.cl")).length
    assert.deepEqual(restriccionesRevocacion(estado, lecturasExternas), [])
    if (momento === "antes de consultar") assert.equal(base.lecturas.length, 0)
  })
}

test("Revocar el asistente al recibir metadatos de Gmail impide descargar el cuerpo", async () => {
  const { createGmailApi } = await import("../../infrastructure/http/gmail/gmail-api.ts")
  const base = bancosConectados(["bancochile"])
  let revoked = false
  const calls: string[] = []
  base.deps.assertAuthorized = async () => { if (revoked) throw new Error("Permiso revocado") }
  const api = createGmailApi(async path => {
    calls.push(path)
    if (path.startsWith("messages?")) return Response.json({ messages: [{ id: "1" }] })
    revoked = true
    return Response.json({ id: "1", internalDate: String(+new Date("2026-12-20T15:00:00Z")), payload: {
      mimeType: "text/plain", headers: [{ name: "From", value: "serviciodetransferencias@bancochile.cl" }, { name: "Subject", value: "Aviso de transferencia de fondos" }],
      body: { data: Buffer.from("comprobante").toString("base64url") },
    } })
  })
  base.deps.mail.listMessagesSince = (_mailbox, ...args) => api.listMessagesSince(...args)
  await assert.rejects(base.consultar("ana"), /Permiso revocado/)
  assert.equal(calls.some(path => path.includes("format=full")), false)
})
