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
    const html = renderToStaticMarkup(createElement(AccountCard, { account, variant }))
    assert.match(html, />US\$19,75</)
  })
}
