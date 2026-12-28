import assert from "node:assert/strict"
import { test } from "node:test"
import { pendingCategorizationFilter } from "./categorize-pending-filter.ts"

test("la categorización pendiente excluye internos, lo ya revisado por el usuario y lo vinculado a una recurrente o cuota", () => {
  assert.deepEqual(pendingCategorizationFilter("user-1"), {
    userId: "user-1",
    categoryId: null,
    status: "confirmed",
    isInternal: false,
    reviewed: false,
    recurringTemplateId: null,
    installmentItemId: null,
  })
})
