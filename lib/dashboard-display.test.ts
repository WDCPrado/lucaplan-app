import { test } from "node:test"
import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import "tsx/esm"
const { MovementRow } = await import("../components/finance/movement-row.tsx")
const { purchase } = await import("../components/landing/landing-data.ts")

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
