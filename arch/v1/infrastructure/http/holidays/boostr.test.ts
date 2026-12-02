import { test } from "node:test"
import assert from "node:assert/strict"
import { parseHolidays } from "./boostr.ts"

test("valida el calendario anual y excluye el feriado bancario", () => {
  const rows = [{date:"2026-01-01",title:"Año Nuevo"},{date:"2026-12-25",title:"Navidad"},{date:"2026-12-31",title:"Feriado bancario"}]
  assert.deepEqual(parseHolidays({status:"success",data:rows},2026).map(x=>x.date), ["2026-01-01","2026-12-25"])
  assert.throws(()=>parseHolidays({status:"success",data:[]},2026))
  assert.throws(()=>parseHolidays({status:"success",data:rows},2027))
})
