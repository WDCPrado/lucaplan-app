import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import "tsx/esm"
import type { AccountDTO } from "../arch/v1/application/finance-use-cases/finance-read.ts"

const { AccountCard } = await import("../components/finance/account-card.tsx")

const account: AccountDTO = {
  id: "usd",
  bankId: "banco",
  bankName: "Banco demo",
  name: "Cuenta en dólares",
  accountType: "checking",
  currency: "USD",
  balance: 19.75,
  color: null,
  cardLast4: null,
  provider: "manual",
  lastSyncedAt: null,
}

const textoDe = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()

function restriccionesTarjeta(
  cara: { banco: string; tipo: string; digitos: string | null; deCuenta?: boolean },
  texto: string
): string[] {
  const encabezado = `${cara.banco} ${cara.tipo}${cara.digitos ? (cara.deCuenta ? ` cta. •••• cuenta terminada en ${cara.digitos}` : ` •••• tarjeta terminada en ${cara.digitos}`) : ""} `
  const errores: string[] = []
  if (!`${texto} `.startsWith(encabezado)) errores.push("arriba van el banco, el tipo y los últimos cuatro")
  if (texto.split(cara.tipo).length !== 2) errores.push("el tipo aparece una vez")
  if (cara.digitos && texto.split(cara.digitos).length !== 2) errores.push("el número aparece una vez")
  if (/estimado/i.test(texto)) errores.push("la tarjeta no habla de saldo estimado")
  return errores
}

test("Modelo · la tarjeta identifica la cuenta arriba y deja el cuerpo para el dinero", () => {
  const cara = { banco: "Banco demo", tipo: "Débito", digitos: "8900" }
  if (!isDeepStrictEqual(restriccionesTarjeta(cara, "Banco demo Débito •••• tarjeta terminada en 8900 Saldo $10"), []))
    throw new Error("El modelo rechaza una tarjeta correcta")
  if (!isDeepStrictEqual(
    restriccionesTarjeta(cara, "Banco demo Saldo $10 •••• 8900 Débito Saldo estimado"),
    ["arriba van el banco, el tipo y los últimos cuatro", "la tarjeta no habla de saldo estimado"]
  )) throw new Error("El modelo acepta la tarjeta anterior")
})

test("La tarjeta de una cuenta manual en dólares muestra US$19,75", () => {
  const texto = textoDe(renderToStaticMarkup(createElement(AccountCard, { account })))
  assert.deepEqual(restriccionesTarjeta({ banco: "Banco demo", tipo: "Débito", digitos: null }, texto), [])
  assert.match(texto, /Saldo US\$19,75/)
  assert.match(texto, /Cuenta en dólares/)
})

test("La tarjeta de crédito conectada muestra su cupo, solo cuatro dígitos y no dice estimado", () => {
  const card: AccountDTO = {
    ...account,
    name: "Tarjeta demo",
    currency: "CLP",
    accountType: "credit_card",
    provider: "bancochile",
    connectionMethod: "email",
    cardLast4: "4111222233332120",
    balance: -300_000,
    buckets: [
      { kind: "credit_national", currency: "CLP", limit: 1_000_000, used: 300_000, available: 700_000, asOf: "2026-12-20T12:00:00.000Z" },
    ],
  }
  const texto = textoDe(renderToStaticMarkup(createElement(AccountCard, { account: card })))
  assert.deepEqual(restriccionesTarjeta({ banco: "Banco demo", tipo: "Crédito", digitos: "2120" }, texto), [])
  assert.match(texto, /Cupo disponible \$700\.000/)
  assert.doesNotMatch(texto, /4111/)
})

test("El número de una cuenta corriente se rotula como cuenta y no como el de su plástico", () => {
  const card: AccountDTO = { ...account, currency: "CLP", cardLast4: "8900", digitsKind: "account" }
  const texto = textoDe(renderToStaticMarkup(createElement(AccountCard, { account: card })))
  assert.deepEqual(restriccionesTarjeta({ banco: "Banco demo", tipo: "Débito", digitos: "8900", deCuenta: true }, texto), [])
})

test("El desglose del neto en pesos identifica la corriente manual negativa como sobregiro", async () => {
  const { LiquidityDetail, liquidityHero } =
    await import("../components/finance/liquidity-detail-modal.tsx")
  const { getCurrentLiquidity } =
    await import("../arch/v1/application/finance-use-cases/finance-read.ts")
  const { Money } = await import("../arch/v1/domain/finance/money.ts")
  const checking = {
    ...account,
    userId: "u",
    externalId: null,
    currency: "CLP",
    id: "cc",
    name: "Corriente",
    balance: Money.of(80_000, "CLP"),
  }
  const accounts = [
    checking,
    {
      ...checking,
      id: "od",
      name: "Segunda corriente",
      balance: Money.of(-200_000, "CLP"),
    },
    { ...checking, id: "ahorro", name: "Ahorro", accountType: "savings" },
    { ...checking, id: "tc", name: "Tarjeta", accountType: "credit_card" },
    {
      ...checking,
      id: "usd",
      name: "Cuenta en dólares",
      currency: "USD",
      balance: Money.of(19.75, "USD"),
    },
    {
      ...checking,
      id: "od-usd",
      name: "Línea USD",
      accountType: "credit_line",
      currency: "USD",
      balance: Money.of(-40, "USD"),
    },
  ]
  const summary = await getCurrentLiquidity(
    {
      accounts: { listByUser: async () => accounts },
    } as unknown as Parameters<typeof getCurrentLiquidity>[0],
    "u"
  )
  const html = renderToStaticMarkup(createElement(LiquidityDetail, { summary }))
  const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")
  assert.deepEqual(liquidityHero(summary), {
    label: "Saldo neto hoy",
    amount: "-$120.000",
    tone: "alert",
  })
  assert.match(
    text,
    /Corriente \$80\.000 Segunda corriente Línea utilizada \$200\.000/
  )
  assert.doesNotMatch(text, /Cuenta en dólares|Ahorro|Tarjeta|Línea USD/)
})

test("La billetera sin cuentas se oculta y una sola cuenta mantiene los centavos sin paginador", async () => {
  const { AccountWallet } =
    await import("../components/finance/account-wallet.tsx")
  const render = (accounts: AccountDTO[]) =>
    renderToStaticMarkup(
      createElement(AccountWallet, { accounts, onOpen() {} })
    )
  assert.equal(render([]), "")
  const html = render([account])
  assert.match(html, /US\$19,75/)
  assert.doesNotMatch(html, /Cuenta siguiente|Cuenta anterior/)
})

test("La billetera separa el cupo de la tarjeta del saldo de la siguiente cuenta", async () => {
  const { AccountWallet } =
    await import("../components/finance/account-wallet.tsx")
  const { accounts } = await import("../components/landing/landing-data.ts")
  const html = renderToStaticMarkup(
    createElement(AccountWallet, { accounts, onOpen() {} })
  )
  assert.match(html, /aria-label="Billetera"/)
  assert.match(html, /Cupo disponible/)
  assert.match(html, /Cuenta siguiente/)
  assert.match(html, /Cuenta anterior/)
  assert.ok(html.includes(accounts[1].bankName))
  assert.ok(html.includes(`1 de ${accounts.length}`))
  assert.match(html, /8901/)
  assert.match(html, /US\$2\.194,60/)
})

const pila = (total: number) => ({
  delante: Math.min(total, 1),
  ocultas: Math.max(0, total - 3),
})

const contarTarjetas = (html: string) => ({
  delante: html.split("data-front=").length - 1,
  ocultas: html.split("data-hidden=").length - 1,
})

test("Fórmula · la billetera muestra una tarjeta delante, hasta dos detrás y oculta el resto", () => {
  if (!isDeepStrictEqual(pila(5), { delante: 1, ocultas: 2 }))
    throw new Error("Con cinco cuentas se ven tres tarjetas y se ocultan dos")
})

test("La billetera apila hasta tres tarjetas y oculta las demás", async () => {
  const { AccountWallet } =
    await import("../components/finance/account-wallet.tsx")
  for (const total of [1, 2, 3, 4, 7]) {
    const esperado = pila(total)
    const accounts = Array.from({ length: total }, (_, i) => ({
      ...account,
      id: `cuenta-${i}`,
    }))
    const html = renderToStaticMarkup(
      createElement(AccountWallet, { accounts, onOpen() {} })
    )
    const real = contarTarjetas(html)
    assert.deepEqual(real, esperado)
  }
})

test("El disponible de la portada coincide con la curva y la cuarta cuota sigue pendiente", async () => {
  const { plan, pace, installments } =
    await import("../components/landing/landing-data.ts")
  assert.equal(
    pace.limit - pace.spend.reduce((sum, day) => sum + day, 0),
    plan.spendable.amount
  )
  const item = installments[0]
  assert.equal(item.outstanding, item.monthly * 9)
  assert.equal(item.paidCount, 3)
  assert.equal(item.total - item.paidCount, 9)
})

test("La misma tarjeta conserva su fondo delante y detrás de la billetera", async () => {
  const { AccountWallet } =
    await import("../components/finance/account-wallet.tsx")
  const { accounts } = await import("../components/landing/landing-data.ts")
  const manual = { ...account, accountType: "savings", color: "#feca44" }
  const render = (front: AccountDTO, back: AccountDTO) =>
    renderToStaticMarkup(
      createElement(AccountWallet, { accounts: [front, back], onOpen() {} })
    )
  for (const card of [...accounts, manual]) {
    const other = card.id === accounts[0].id ? accounts[1] : accounts[0]
    const backgrounds = (html: string) =>
      [...html.matchAll(/class="account-card [^"]*"[^>]*style="([^"]+)"/g)].map(
        (match) => match[1]
      )
    const front = backgrounds(render(card, other))[0]
    const back = backgrounds(render(other, card))[1]
    assert.ok(front)
    assert.equal(back, front, card.name)
  }
})

test("Las dos tarjetas de crédito de la portada se distinguen y se respeta el color guardado", async () => {
  const { accounts } = await import("../components/landing/landing-data.ts")
  const { accountCardBackground } =
    await import("../components/finance/account-card.tsx")
  const [chile, bice] = accounts.filter((a) => a.accountType === "credit_card")
  assert.notDeepEqual(accountCardBackground(chile), accountCardBackground(bice))
  for (const a of accounts)
    assert.equal(
      accountCardBackground({ ...a, color: "#872365" }).backgroundColor,
      "#872365"
    )
})

function restriccionesVista(
  cuenta: { registrado: number; porConfirmar: number; ajeno: number },
  vista: { banco: number; disponible: number }
) {
  const errores: string[] = []
  if (vista.banco - cuenta.porConfirmar !== cuenta.registrado) errores.push("El banco incluye el abono que falta confirmar")
  if (vista.disponible + cuenta.ajeno !== vista.banco) errores.push("Lo disponible es el banco sin la plata ajena")
  return errores
}

test("Modelo · lo que hay en el banco incluye la plata ajena y lo disponible no", () => {
  const cuenta = { registrado: 30_000, porConfirmar: 5_000_000, ajeno: 5_000_000 }
  if (!isDeepStrictEqual(restriccionesVista(cuenta, { banco: 5_030_000, disponible: 30_000 }), [])) throw new Error("vista correcta rechazada")
  if (!isDeepStrictEqual(restriccionesVista(cuenta, { banco: 30_000, disponible: 30_000 }), [
    "El banco incluye el abono que falta confirmar", "Lo disponible es el banco sin la plata ajena",
  ])) throw new Error("aceptó esconder la plata que ya entró")
})

test("Dada una cuenta con plata de terceros, cuando cambio entre banco y disponible, entonces la tarjeta muestra el total real o solo lo mío", async () => {
  const { AccountCard } = await import("../components/finance/account-card.tsx")
  const { listAccounts } = await import("../arch/v1/application/finance-use-cases/finance-read.ts")
  const { Money } = await import("../arch/v1/domain/finance/money.ts")
  const cuenta = { registrado: 30_000, porConfirmar: 5_000_000, ajeno: 5_000_000 }
  const clp = (n: number) => Money.of(n, "CLP")
  const vista = async (cuenta: { registrado: number; ajeno: number }) => {
    const [dto] = await listAccounts({
      accounts: { listByUser: async () => [{ ...account, userId: "u", externalId: null, currency: "CLP", accountType: "checking", balance: clp(cuenta.registrado) }] },
      banks: { listByUser: async () => [] },
      balanceBuckets: { listByUser: async () => [] },
      thirdPartyFunds: { listByUser: async () => [{
        id: "f", userId: "u", accountId: account.id, party: "Ana", purpose: "Viaje", currency: "CLP", createdAt: new Date(),
        entries: [{ id: "e", fundId: "f", transactionId: "t", kind: "received", amount: clp(cuenta.ajeno), date: "2026-12-30", description: "", evidence: "x", channel: "app", origin: "receipt", createdAt: new Date(), voidedAt: null, voidReason: null }],
      }] },
    } as unknown as Parameters<typeof listAccounts>[0], "u")
    const monto = (view: "bank" | "available") => {
      const texto = textoDe(renderToStaticMarkup(createElement(AccountCard, { account: dto, view })))
      return Number(/(?:En el banco|Disponible) (-?\$[\d.]+)/.exec(texto)![1].replace(/[$.]/g, ""))
    }
    return { banco: monto("bank"), disponible: monto("available") }
  }
  const salida = await vista(cuenta)
  assert.deepEqual(restriccionesVista(cuenta, salida), [])
  assert.deepEqual(await vista({ registrado: -100_000, ajeno: 1_000_000 }), { banco: 900_000, disponible: -100_000 })
})
