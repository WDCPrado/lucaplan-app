import assert from "node:assert/strict"
import test from "node:test"
import { isReelDate, isReelTime } from "./date-reel-value.ts"

test("reel dates reject impossible and incomplete dates and include both period boundaries", () => {
  for (const value of [
    null,
    "",
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-12",
    "2026-12-10T09:00",
  ]) {
    assert.equal(isReelDate(value), false, String(value))
  }
  assert.equal(isReelDate("2028-02-29"), true)
  assert.equal(isReelDate("2026-11-22", "2026-11-22", "2026-12-23"), true)
  assert.equal(isReelDate("2026-12-23", "2026-11-22", "2026-12-23"), true)
  assert.equal(isReelDate("2026-11-21", "2026-11-22", "2026-12-23"), false)
  assert.equal(isReelDate("2026-12-24", "2026-11-22", "2026-12-23"), false)
})

test("time preserves minute precision and the complete 24-hour day", () => {
  for (const value of ["00:00", "09:03", "23:59"])
    assert.equal(isReelTime(value), true)
  for (const value of [null, "", "24:00", "12:60", "9:00", "09:00 PM"])
    assert.equal(isReelTime(value), false)
})
