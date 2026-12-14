import { test } from "node:test"
import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import "tsx/esm"
const { SpendPaceChart } =
  await import("../components/finance/spend-pace-chart.tsx")
const { MovementRow } = await import("../components/finance/movement-row.tsx")
const { purchase } = await import("../components/landing/landing-data.ts")

for (const limit of [0, -1000, 30000]) {
  test(`Con base de ${limit} la curva muestra el gasto y compara solo si hay ritmo`, () => {
    const html = renderToStaticMarkup(
      createElement(SpendPaceChart, {
        days: ["2026-12-01", "2026-12-02"],
        spend: [10000, 0],
        lastIndex: 0,
        current: true,
        limit,
        planTotals: { spent: 110000, limit },
      })
    )
    assert.match(html, /role="img"/)
    assert.match(html, /Gasto con ritmo/)
    assert.match(html, /\$10\.000/)
    assert.doesNotMatch(html, /aria-expanded/)
    if (limit > 0) assert.match(html, /Ritmo del plan/)
    else
      assert.doesNotMatch(
        html,
        /Ritmo del plan|sobre el ritmo|sobre lo previsto|ritmo ideal/
      )
  })
}

test("Un gasto sin tope no anuncia un exceso", () => {
  for (const categoryLimit of [null, 0, 20000]) {
    const html = renderToStaticMarkup(
      createElement(MovementRow, {
        tx: { ...purchase, remaining: -3500, categoryLimit },
      })
    )
    assert.equal(html.includes("sobre el tope"), !!categoryLimit)
  }
})

test("Las filas separan la categoría, el estado y el exceso sin puntos intermedios", () => {
  const pending = renderToStaticMarkup(
    createElement(MovementRow, {
      tx: {
        ...purchase,
        status: "pending",
        categoryName: "Vivienda",
        recurringTemplateId: "rent",
      },
    })
  )
  assert.match(pending, /Vivienda/)
  assert.match(pending, /Recurrente por cobrar/)
  const reimbursed = renderToStaticMarkup(
    createElement(MovementRow, {
      tx: {
        ...purchase,
        reimbursementCount: 1,
        categoryLimit: 20000,
        remaining: -3500,
      },
    })
  )
  assert.match(reimbursed, /Con reembolso/)
  assert.match(reimbursed, /\$3\.500 sobre el tope/)
  assert.doesNotMatch(pending + reimbursed, /·/)
})
