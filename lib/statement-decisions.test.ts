import assert from "node:assert/strict"
import test from "node:test"
import {
  additionDetail,
  correctionDetail,
  decisionOptions,
  firstDecisions,
  needsDecision,
  withDecisions,
} from "../components/finance/reconciliation/statement-decisions.ts"
import type { ReconciliationProposal } from "./schemas/bank-reconciliation.ts"

const date = "2026-11-10"
const row = {
  rowIndex: 0,
  date,
  description: "Comercio de prueba",
  amount: 2000,
  currency: "CLP",
  direction: "debit",
  kind: "purchase",
} as const

function proposal(): ReconciliationProposal {
  return {
    reconcileInput: {
      accountId: "cuenta",
      snapshotAt: "2026-11-11T01:00:00Z", // Aún es el 10 en Chile.
      source: "Cartola de prueba",
      buckets: [
        { kind: "cash", currency: "CLP", available: 50000, limit: 0, used: 0 },
      ],
      includedSameDayIds: ["con-fila"],
      excludedSameDayIds: ["sin-fila"],
      corrections: [],
      additions: [],
      retentions: [
        { transactionId: "anterior", evidence: "Sin fila el día 9" },
        { transactionId: "corte", evidence: "Sin fila el día 10" },
      ],
    },
    rows: [row],
    ambiguous: [],
    matched: [],
    skipped: [],
    skippedBeforeCutoff: 0,
  }
}

test("Conservar un aviso solo lo reproyecta si es del día del corte y al volver a marcarlo se recupera la evidencia", () => {
  const p = proposal()
  const original = structuredClone(p.reconcileInput.retentions)
  const kept = new Map([["corte", date]])
  const first = withDecisions(p, { rows: {}, kept })
  assert.deepEqual(first.retentions, [original![0]])
  assert.deepEqual(first.excludedSameDayIds, ["sin-fila", "corte"])
  kept.set("anterior", "2026-11-09")
  const both = withDecisions(p, { rows: {}, kept })
  assert.deepEqual(both.retentions, [])
  assert.deepEqual(both.excludedSameDayIds, ["sin-fila", "corte"])
  kept.delete("corte")
  const again = withDecisions(p, { rows: {}, kept })
  assert.deepEqual(again.retentions, [original![1]])
  assert.deepEqual(again.excludedSameDayIds, ["sin-fila"])
  assert.deepEqual(p.reconcileInput.retentions, original)
  assert.equal("accountId" in again, false)
})

test("Conservar un aviso respeta el candidato elegido y reproyecta solo los demás sin repetirlos", () => {
  const p = proposal()
  p.ambiguous.push({
    rowIndex: 0,
    reason: "multiple_candidates",
    candidates: ["a", "b"].map((id) => ({ ...row, id, categoryId: null })),
    addition: null,
  })
  p.reconcileInput.excludedSameDayIds = ["a", "b"]
  const kept = new Map([["corte", date]])
  const input = withDecisions(p, { rows: { 0: "b" }, kept })
  assert.deepEqual(input.includedSameDayIds, ["con-fila", "b"])
  assert.deepEqual(input.excludedSameDayIds, ["a", "corte"])
  assert.deepEqual(input.corrections, [])
  assert.deepEqual(input.additions, [])

  p.reconcileInput.excludedSameDayIds = ["b"]
  p.ambiguous[0].candidates.shift()
  const only = withDecisions(p, { rows: { 0: "b" }, kept: new Map() })
  assert.equal(only.excludedSameDayIds, undefined)
})

test("Una cuota protegida o una fila sin opciones queda fuera sin bloquear Aplicar", () => {
  const item = { rowIndex: 0, candidates: [], addition: null }
  assert.equal(needsDecision({ ...item, reason: "installment" }), false)
  assert.equal(needsDecision({ ...item, reason: "card_payment" }), false)
  assert.equal(needsDecision({ ...item, reason: "multiple_candidates" }), false)
  assert.equal(
    needsDecision({ ...item, reason: "reversal_without_charge" }),
    true
  )
  assert.equal(
    needsDecision({
      ...item,
      reason: "multiple_candidates",
      candidates: [{ ...row, id: "a", categoryId: null }],
    }),
    true
  )
})

const addition = {
  date,
  description: "Tienda de prueba",
  amount: 2000,
  currency: "CLP",
  direction: "debit",
  categoryId: null,
  isInternal: false,
  evidence: "Fila de prueba",
} as const

test("Si la única propuesta es agregar, también puedo omitir la fila sin crear ni corregir un movimiento", () => {
  const p = proposal()
  p.ambiguous = [
    { rowIndex: 0, reason: "multiple_candidates", candidates: [], addition },
  ]
  const [item] = p.ambiguous
  const options = decisionOptions(item, undefined, new Set(), date)
  assert.deepEqual(
    options.map((o) => o.value),
    ["otro", "omitir"]
  )
  const add = withDecisions(p, { rows: { 0: "otro" }, kept: new Map() })
  assert.deepEqual(add.additions, [addition])
  const omit = withDecisions(p, { rows: { 0: "omitir" }, kept: new Map() })
  assert.deepEqual(omit.additions, [])
  assert.deepEqual(omit.corrections, [])
  assert.deepEqual(
    decisionOptions({ ...item, addition: null }, undefined, new Set(), date),
    []
  )
})

test("Omitir la fila deja libres los candidatos y conserva las exclusiones del día del corte", () => {
  const p = proposal()
  p.ambiguous = [
    {
      rowIndex: 0,
      reason: "multiple_candidates",
      candidates: [{ ...row, id: "aviso", categoryId: null }],
      addition: null,
    },
  ]
  const [item] = p.ambiguous
  const options = decisionOptions(item, undefined, new Set(["aviso"]), date)
  assert.equal(options[0].taken, true)
  assert.equal(options[1].value, "omitir")
  const input = withDecisions(p, { rows: { 0: "omitir" }, kept: new Map() })
  assert.deepEqual(input.excludedSameDayIds, ["sin-fila", "aviso"])
  assert.deepEqual(input.includedSameDayIds, ["con-fila"])
  assert.deepEqual(input.corrections, [])
})

test("El reverso identifica el cargo que anula por glosa, fecha y monto en su moneda", () => {
  const credit = {
    ...addition,
    bucketId: "caja",
    direction: "credit",
    creditKind: "reversal",
  } as const
  const linked = { ...credit, reversalOfId: "cargo" }
  const detail = additionDetail({
    ...linked,
    reversedCharge: {
      description: "Compra original",
      date: "2026-11-08",
      amount: 12.34,
      currency: "USD",
    },
  })
  assert.match(detail, /Se anula el cargo/)
  assert.match(detail, /Compra original/)
  assert.match(detail, /8 de noviembre/)
  assert.match(detail, /US\$12,34/)
  assert.match(additionDetail(linked), /Se anula el cargo/)
  assert.equal(additionDetail(credit), "Reverso")
})

test("El vínculo recurrente de una corrección se muestra junto al cambio de fecha", () => {
  const before = { ...addition, id: "cargo" }
  const after = {
    ...before,
    date: "2026-11-08",
    recurringTemplateId: "mensual",
  }
  const detail = correctionDetail({ before, after })
  assert.match(detail, /Fecha .* → /)
  assert.match(detail, /Se vincula a un pago recurrente/)
  assert.equal(correctionDetail({ before, after: before }), "")
  assert.equal(
    correctionDetail({ before, after: { ...after, date: before.date } }),
    additionDetail({
      ...addition,
      bucketId: "caja",
      recurringTemplateId: "mensual",
    })
  )
})

test("al elegir un cobro recurrente se liquida la diferencia sin cambiar su categoría", () => {
  const p = proposal()
  p.ambiguous.push({
    rowIndex: 0,
    reason: "multiple_candidates",
    candidates: [
      {
        ...row,
        id: "a",
        amount: 1950,
        categoryId: "plan",
        recurringOnly: true,
      },
    ],
    addition: null,
  })
  const { corrections } = withDecisions(p, {
    rows: { 0: "a" },
    kept: new Map(),
  })
  assert.equal(corrections[0].settleRecurringCharge, true)
  assert.equal(corrections[0].categoryId, "plan")
})

test("al elegir un reverso del día del corte se retira el cargo anulado de los incluidos", () => {
  const p = proposal()
  p.rows[0] = { ...row, kind: "reversal", direction: "credit" }
  p.ambiguous.push({
    rowIndex: 0,
    reason: "multiple_candidates",
    candidates: [{ ...row, id: "con-fila", categoryId: null }],
    addition: { ...addition, direction: "credit", creditKind: "reversal" },
  })
  const result = withDecisions(p, { rows: { 0: "con-fila" }, kept: new Map() })
  assert.equal(result.additions[0].reversalOfId, "con-fila")
  assert.deepEqual(result.includedSameDayIds, [])
})

test("Elegir el abono que ya existe para un reverso lo incluye en el corte sin crear ni anular", () => {
  const p = proposal()
  p.rows = [{ ...row, kind: "reversal", direction: "credit" }]
  p.ambiguous.push({
    rowIndex: 0,
    reason: "multiple_candidates",
    candidates: ["a", "b"].map((id) => ({
      ...row,
      id,
      direction: "credit" as const,
      categoryId: null,
    })),
    addition: { ...addition, direction: "credit", creditKind: "reversal" },
  })
  p.reconcileInput.excludedSameDayIds = ["a", "b"]
  const input = withDecisions(p, { rows: { 0: "b" }, kept: new Map() })
  assert.deepEqual(input.includedSameDayIds, ["con-fila", "b"])
  assert.deepEqual(input.excludedSameDayIds, ["a"])
  assert.deepEqual(input.additions, [])
  assert.deepEqual(input.corrections, [])
})

test("Confirmar un reembolso existente, agregar otro o elegir traspaso generan entradas distintas", () => {
  const p = proposal()
  const credit = { ...addition, direction: "credit" } as const
  const reimbursement = { ...credit, creditKind: "reimbursement" } as const
  const ownTransfer = {
    ...credit,
    isInternal: true,
    internalKind: "own_transfer",
  } as const
  p.rows = [{ ...row, direction: "credit", kind: "own_transfer" }]
  p.ambiguous = [
    {
      rowIndex: 0,
      reason: "transfer_kind",
      addition: null,
      transferOptions: { ownTransfer, reimbursement },
      candidates: [
        {
          ...row,
          id: "sin-fila",
          categoryId: null,
          creditKind: "reimbursement",
        },
      ],
    },
  ]
  assert.ok(needsDecision(p.ambiguous[0]))
  const options = decisionOptions(p.ambiguous[0], undefined, new Set(), date)
  assert.deepEqual(
    options.map((o) => o.value),
    ["sin-fila", "reimbursement", "ownTransfer"]
  )
  assert.match(options[0].detail, /Reembolso/)
  const choose = (value: string) =>
    withDecisions(p, { rows: { 0: value }, kept: new Map() })
  const same = choose("sin-fila")
  assert.deepEqual(same.includedSameDayIds, ["con-fila", "sin-fila"])
  assert.equal(same.excludedSameDayIds, undefined)
  assert.deepEqual(same.additions, [])
  assert.deepEqual(choose("ownTransfer").additions, [ownTransfer])
  assert.deepEqual(choose("reimbursement").additions, [reimbursement])
  assert.throws(() => choose("omitir"), /abono/)
  const item = p.ambiguous[0]
  for (const day of ["2026-11-09", date, "2026-11-11"]) {
    item.candidates[0].date = day
    const canSkip = (assigned: string[]) =>
      decisionOptions(item, undefined, new Set(assigned), date).some(
        (o) => o.value === "omitir"
      )
    assert.equal(canSkip([]), day < date)
    assert.ok(canSkip(["sin-fila"]))
  }
  item.candidates[0].date = date
  p.ambiguous.push({ ...item, rowIndex: 1 })
  p.rows.push({ ...p.rows[0], rowIndex: 1 })
  const other = withDecisions(p, {
    rows: { 0: "omitir", 1: "sin-fila" },
    kept: new Map(),
  })
  assert.equal(other.excludedSameDayIds, undefined)
  assert.throws(
    () =>
      withDecisions(p, {
        rows: { 0: "omitir", 1: "ownTransfer" },
        kept: new Map(),
      }),
    /abono/
  )
})

test("Una cartola parcial conserva todos los avisos por defecto y solo anula una retención confirmada", () => {
  const p = proposal()
  p.retentionNotices = p.reconcileInput.retentions!.map(
    ({ transactionId, evidence }, i) => ({
      before: {
        ...row,
        id: transactionId,
        date: i ? date : "2026-11-09",
        categoryId: null,
      },
      evidence,
    })
  )
  p.reconcileInput.retentions = []
  const decisions = firstDecisions(p)
  const safe = withDecisions(p, decisions)
  assert.deepEqual(safe.retentions, [])
  assert.deepEqual(safe.excludedSameDayIds, ["sin-fila", "corte"])
  const kept = new Map(decisions.kept)
  kept.delete("corte")
  const confirmed = withDecisions(p, { ...decisions, kept })
  assert.deepEqual(confirmed.retentions, [
    { transactionId: "corte", evidence: "Sin fila el día 10" },
  ])
  assert.deepEqual(confirmed.excludedSameDayIds, ["sin-fila"])
})

test("Una propuesta de la versión anterior no permite aplicar anulaciones premarcadas", () => {
  assert.throws(() => firstDecisions(proposal()), /Actualiza la página/)
})
