import assert from "node:assert/strict"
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

for (const variant of ["tone", "art"] as const) {
  test(`La tarjeta ${variant} de una cuenta manual en dólares muestra US$19,75`, () => {
    const html = renderToStaticMarkup(
      createElement(AccountCard, { account, variant })
    )
    assert.match(html, />US\$19,75</)
  })

  test(`La tarjeta ${variant} identifica el cupo de crédito por separado del saldo de la cuenta`, () => {
    const card = {
      ...account,
      name: "Tarjeta demo",
      currency: "CLP",
      accountType: "credit_card",
      balance: -300_000,
      buckets: [
        {
          kind: "credit_national",
          currency: "CLP",
          limit: 1_000_000,
          used: 300_000,
          available: 700_000,
          asOf: null,
        },
      ],
    }
    const html = renderToStaticMarkup(
      createElement(AccountCard, { account: card, variant })
    )
    assert.match(html.replace(/<[^>]*>/g, " "), /Cupo disponible\s+\$700\.000/)
  })
}

test("El desglose del neto en pesos identifica la corriente manual negativa como sobregiro", async () => {
  const { LiquidityDetail } =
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
  assert.match(text, /Saldo neto hoy -\$120\.000/)
  assert.match(
    text,
    /Corriente \$80\.000 Segunda corriente Línea utilizada \$200\.000/
  )
  assert.doesNotMatch(text, /Cuenta en dólares|Ahorro|Tarjeta|Línea USD/)
})
