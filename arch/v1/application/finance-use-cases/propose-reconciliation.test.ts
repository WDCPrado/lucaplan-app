// WDC-183 · ronda 3: bordes de la propuesta que la previsualización rechazaba o contaba dos veces.
// Cada caso pasa la propuesta por planBankReconciliation: lo propuesto tiene que ser aceptable.
import test from "node:test"
import assert from "node:assert/strict"
import { proposeReconciliation } from "./propose-reconciliation.ts"
import { planBankReconciliation } from "./bank-reconciliation.ts"
import type {
  ReconciliationMovement,
  ReconciliationState,
} from "../../domain/finance/bank-reconciliation.domain.ts"
import {
  reconciliationProposalSchema,
  type StatementDocument,
} from "../../../../lib/schemas/bank-reconciliation.ts"

type Row = StatementDocument["rows"][number]
const NOW = new Date("2026-11-12T15:00:00Z")
const SNAPSHOT = "2026-11-10T18:00:00-03:00"

const mov = (
  id: string,
  date: string,
  description: string,
  amount: number,
  over: Partial<ReconciliationMovement> = {}
): ReconciliationMovement => ({
  id,
  date,
  description,
  amount,
  currency: "CLP",
  direction: "debit",
  categoryId: "gasto",
  bucketId: "cash",
  status: "confirmed",
  isInternal: false,
  bankReceivedAt: null,
  linked: false,
  reimbursementAmount: 0,
  updatedAt: "2026-11-10T00:00:00Z",
  origin: "email",
  ...over,
})
const categories = [
  { id: "gasto", type: "expense" },
  { id: "sueldo", type: "income" },
]
const checking = (movements: ReconciliationMovement[]): ReconciliationState => ({
  accountType: "checking",
  reconciledUntil: null,
  buckets: [
    { id: "cash", kind: "cash", currency: "CLP", reconciledAt: null },
    { id: "od", kind: "overdraft", currency: "CLP", reconciledAt: null },
  ],
  movements,
  categories,
})
const card = (movements: ReconciliationMovement[]): ReconciliationState => ({
  accountType: "credit_card",
  reconciledUntil: null,
  buckets: [{ id: "nat", kind: "credit_national", currency: "CLP", reconciledAt: null }],
  movements: movements.map((m) => ({ ...m, bucketId: "nat" })),
  categories,
})
const row = (date: string, description: string, amount: number, over: Partial<Row> = {}): Row => ({
  date,
  description,
  amount,
  currency: "CLP",
  direction: "debit",
  kind: "purchase",
  ...over,
})
const checkingDoc = (rows: Row[], extra: StatementDocument["buckets"] = []): StatementDocument => ({
  snapshotAt: SNAPSHOT,
  source: "Cartola corriente",
  buckets: [
    { kind: "cash", currency: "CLP", limit: 0, used: 0, available: 400_000 },
    { kind: "overdraft", currency: "CLP", limit: 500_000, used: 0, available: 500_000 },
    ...extra,
  ],
  rows,
})
const cardDoc = (rows: Row[]): StatementDocument => ({
  snapshotAt: SNAPSHOT,
  source: "Cartola tarjeta",
  buckets: [{ kind: "credit_national", currency: "CLP", limit: 1_000_000, used: 0, available: 1_000_000 }],
  rows,
})
const propose = (state: ReconciliationState, doc: StatementDocument) => {
  const p = proposeReconciliation(state, "cuenta", doc)
  reconciliationProposalSchema.parse(p)
  return { p, plan: planBankReconciliation(state, p.reconcileInput, NOW) }
}

test("B1: una fila de cuota no corrige la compra del mismo comercio; queda para pagar_cuota", () => {
  const { p } = propose(
    card([mov("compra", "2026-11-05", "FALABELLA", 120_000)]),
    cardDoc([row("2026-11-06", "FALABELLA", 10_000, { kind: "installment", installment: { n: 1, of: 12 } })])
  )
  assert.deepEqual(p.reconcileInput.corrections, [])
  assert.deepEqual(p.ambiguous.map((a) => a.reason), ["installment"])
})

test("B2/B3: retención no toca internos; sí legacy sin fila en ambos sentidos; el plan la acepta", () => {
  const state = checking([
    mov("pago-tc", "2026-11-04", "PAGO TARJETA", 300_000, { isInternal: true, internalKind: "card_payment", categoryId: null }),
    mov("legacy-cargo", "2026-11-05", "ARRIENDO A MANO", 350_000, { origin: "legacy" }),
    mov("legacy-sueldo", "2026-11-06", "SUELDO A MANO", 1_500_000, { origin: "legacy", direction: "credit", categoryId: "sueldo", creditKind: "income" }),
  ])
  const { p, plan } = propose(state, checkingDoc([row("2026-11-01", "COPEC", 20_000)]))
  const retentions = p.retentionNotices!.map(({before, evidence}) => ({transactionId: before.id, evidence}))
  assert.deepEqual(retentions.map(r => r.transactionId).sort(), ["legacy-cargo", "legacy-sueldo"])
  assert.deepEqual(plan.retentions, [])
  assert.equal(planBankReconciliation(state, { ...p.reconcileInput, retentions }, NOW).retentions.length, 2)
  // El plan rechaza anular un interno aunque venga del correo.
  assert.throws(
    () => planBankReconciliation(state, { ...p.reconcileInput, retentions: [{ transactionId: "pago-tc", evidence: "x" }] }, NOW),
    /interno/
  )
})

test("B4: la fila de pago de línea empareja con el pago de línea del correo antiguo (abono en la línea)", () => {
  const { p } = propose(
    checking([mov("aviso", "2026-11-05", "Pago de línea de crédito", 100_000, { direction: "credit", isInternal: true, internalKind: "overdraft_payment", bucketId: "od", categoryId: null })]),
    checkingDoc([row("2026-11-05", "PAGO LINEA CREDITO", 100_000, { kind: "overdraft_payment" })])
  )
  assert.deepEqual(p.matched, [{ rowIndex: 0, transactionId: "aviso" }])
  assert.deepEqual(p.reconcileInput.additions, [])
})

test("B5/B6: par exacto fechado en la app después del corte se lleva a la fecha de la fila; si es el día del corte va incluido", () => {
  const { p, plan } = propose(
    checking([
      mov("tarde", "2026-11-11", "UBER", 5990),
      mov("tarde-hoy", "2026-11-11", "CABIFY", 7000),
    ]),
    checkingDoc([row("2026-11-09", "UBER", 5990), row("2026-11-10", "CABIFY", 7000)])
  )
  assert.deepEqual(
    p.reconcileInput.corrections.map((c) => [c.transactionId, c.date]).sort(),
    [["tarde", "2026-11-09"], ["tarde-hoy", "2026-11-10"]]
  )
  assert.deepEqual(p.reconcileInput.includedSameDayIds, ["tarde-hoy"])
  assert.deepEqual(plan.replayedIds, [], "no se reproyectan: el saldo del documento ya los trae")
})

test("B7: movimiento del día del corte sin fila ni retención va en excludedSameDayIds y se reproyecta", () => {
  const { p, plan } = propose(
    checking([mov("cartola-hoy", "2026-11-10", "CABIFY", 7000, { origin: "statement" })]),
    checkingDoc([row("2026-11-09", "COPEC", 20_000)])
  )
  assert.deepEqual(p.reconcileInput.excludedSameDayIds, ["cartola-hoy"])
  assert.deepEqual(plan.replayedIds, ["cartola-hoy"])
  // Sin la lista, el plan sigue pidiendo la decisión.
  assert.throws(
    () => planBankReconciliation(checking([mov("cartola-hoy", "2026-11-10", "CABIFY", 7000, { origin: "statement" })]), { ...p.reconcileInput, excludedSameDayIds: [] }, NOW),
    /día del corte/
  )
})

test("B8: fila en USD y cupo que la cuenta no tiene quedan fuera e informados; el resto se previsualiza", () => {
  const { p, plan } = propose(
    checking([]),
    checkingDoc(
      [row("2026-11-05", "AMAZON", 20, { currency: "USD" }), row("2026-11-06", "JUMBO", 30_000)],
      [{ kind: "credit_international", currency: "USD", limit: 1000, used: 0, available: 1000 }]
    )
  )
  assert.deepEqual(p.skipped.map((s) => [s.rowIndex, s.reason]), [
    [0, "currency_without_bucket"],
    [undefined, "bucket_not_in_account"],
  ])
  assert.ok(p.skipped.every((s) => s.detail.length > 0))
  assert.deepEqual(p.rows.map((r) => r.rowIndex), [1])
  assert.deepEqual(p.reconcileInput.buckets.map((b) => b.kind), ["cash", "overdraft"])
  assert.equal(plan.additions.length, 1)
})

test("B10: un candidato que no admite corregir importe no se ofrece; queda solo el alta, que el plan acepta", () => {
  const { p } = propose(
    card([mov("con-reembolso", "2026-11-05", "LIDER", 50_000, { reimbursementAmount: 10_000 })]),
    cardDoc([row("2026-11-05", "LIDER", 55_000)])
  )
  assert.deepEqual(p.reconcileInput.corrections, [])
  assert.equal(p.ambiguous.length, 1)
  assert.deepEqual(p.ambiguous[0].candidates, [])
  const alta = p.ambiguous[0].addition!
  assert.deepEqual(alta.distinctFrom?.map((d) => d.transactionId), ["con-reembolso"])
  const state = card([mov("con-reembolso", "2026-11-05", "LIDER", 50_000, { reimbursementAmount: 10_000 })])
  assert.doesNotThrow(() =>
    planBankReconciliation(state, { ...p.reconcileInput, additions: [alta] }, NOW)
  )
})

test("B10: un cobro recurrente vinculado con otro importe se propone como liquidación que el plan acepta", () => {
  const state = card([mov("netflix", "2026-11-05", "NETFLIX", 9990, { linked: true, recurringOnly: true })])
  const { p } = propose(state, cardDoc([row("2026-11-05", "NETFLIX", 10_490)]))
  assert.deepEqual(
    p.reconcileInput.corrections.map((c) => [c.transactionId, c.amount, c.settleRecurringCharge]),
    [["netflix", 10_490, true]]
  )
})

test("B19: la evidencia nunca pasa de 2000 caracteres", () => {
  const long = (c: string) => c.repeat(1990)
  const { p } = propose(
    checking([mov("viejo", "2026-11-05", long("Y"), 1000)]),
    { ...checkingDoc([row("2026-11-01", long("X"), 2000)]), source: long("Z") }
  )
  const all = [
    ...p.reconcileInput.additions.map((a) => a.evidence),
    ...p.reconcileInput.corrections.map((c) => c.evidence),
    ...(p.retentionNotices ?? []).map((r) => r.evidence),
  ]
  assert.ok(all.length > 0 && all.every((e) => e.length <= 2000))
})

test("reverso: el plan acepta el alta aunque distinctFrom traiga el mismo cargo que anula (la UI lo puede enviar)", () => {
  const state = checking([mov("cargo", "2026-11-04", "PEDIDOSYA", 12_000)])
  const { p, plan } = propose(
    state,
    checkingDoc([row("2026-11-06", "PEDIDOSYA", 12_000, { direction: "credit", kind: "reversal" })])
  )
  const [alta] = p.reconcileInput.additions
  assert.equal(alta.reversalOfId, "cargo")
  assert.equal(plan.additions.length, 1)
  const withTarget = { ...alta, distinctFrom: [{ transactionId: "cargo", evidence: "es el que anula" }] }
  assert.doesNotThrow(() =>
    planBankReconciliation(state, { ...p.reconcileInput, additions: [withTarget] }, NOW)
  )
})

test("B10 en el día del corte: el cargo con reembolso que no se ofrece no bloquea el plan; la cartola ya lo trae, no se reproyecta", () => {
  const state = card([mov("con-reembolso", "2026-11-10", "LIDER", 50_000, { reimbursementAmount: 10_000 })])
  const { p, plan } = propose(state, cardDoc([row("2026-11-10", "LIDER", 55_000)]))
  assert.deepEqual(p.ambiguous[0].candidates, [])
  assert.deepEqual(p.reconcileInput.includedSameDayIds, ["con-reembolso"])
  assert.equal(p.reconcileInput.excludedSameDayIds, undefined)
  assert.deepEqual(plan.replayedIds, [])
  // Y si la persona elige el alta, el plan también la acepta.
  assert.doesNotThrow(() =>
    planBankReconciliation(state, { ...p.reconcileInput, additions: [p.ambiguous[0].addition!] }, NOW)
  )
})

test("reverso: no anula un cargo interno ni uno que otra fila deja para decidir", () => {
  const { p } = propose(
    checking([
      mov("interno", "2026-11-05", "PEDIDOSYA", 12_000, { isInternal: true, internalKind: "own_transfer", categoryId: null }),
      mov("dudoso-1", "2026-11-04", "PEDIDOSYA", 12_000),
      mov("dudoso-2", "2026-11-04", "PEDIDOSYA", 12_000),
    ]),
    checkingDoc([
      // Misma fecha y comercio, otro importe: los dos cargos quedan como candidatos de esta fila.
      row("2026-11-04", "PEDIDOSYA", 13_000),
      row("2026-11-06", "PEDIDOSYA", 12_000, { direction: "credit", kind: "reversal" }),
    ])
  )
  assert.ok(p.reconcileInput.additions.every((a) => !a.reversalOfId))
  assert.deepEqual(
    p.ambiguous.map((a) => [a.rowIndex, a.reason, a.candidates.map((c) => c.id)]),
    [
      [0, "multiple_candidates", ["dudoso-1", "dudoso-2"]],
      [1, "reversal_without_charge", []],
    ]
  )
})

test("corriente: dos movimientos del día del corte sin aviso del banco que el documento no trae se reproyectan", () => {
  const { p, plan } = propose(
    checking([
      mov("a", "2026-11-10", "CABIFY", 7000, { origin: "statement" }),
      mov("b", "2026-11-10", "UBER", 5000, { origin: "statement" }),
    ]),
    checkingDoc([row("2026-11-09", "COPEC", 20_000)])
  )
  assert.deepEqual(p.reconcileInput.excludedSameDayIds, ["a", "b"])
  assert.deepEqual(plan.replayedIds, ["a", "b"])
  // 400.000 de caja menos los dos posteriores al corte.
  assert.equal(plan.projectedBuckets.find((b) => b.kind === "cash")!.available, 388_000)
})

test("A igual fecha e importe, la glosa identifica el comercio aunque su ID venga después", () => {
  const { p } = propose(
    checking([
      mov("a", "2026-11-05", "Farmacia Brisa", 12_000),
      mov("z", "2026-11-05", "Café Lila", 12_000),
    ]),
    checkingDoc([row("2026-11-05", "CAFE LILA", 12_000)])
  )
  assert.deepEqual(p.matched, [{ rowIndex: 0, transactionId: "z" }])
})

test("Si la glosa no desempata dos cargos del mismo día e importe, ambos quedan para revisión sin anularse", () => {
  const { p, plan } = propose(
    checking([
      mov("farmacia", "2026-11-05", "Farmacia Brisa", 12_000),
      mov("cafe", "2026-11-05", "Café Lila", 12_000),
    ]),
    checkingDoc([row("2026-11-05", "COMPRA DEBITO", 12_000)])
  )
  assert.deepEqual(p.matched, [])
  assert.deepEqual(
    p.ambiguous.map((a) => [a.rowIndex, a.reason, a.candidates.map((c) => c.id).sort()]),
    [[0, "multiple_candidates", ["cafe", "farmacia"]]]
  )
  assert.deepEqual(plan.additions, [])
  assert.deepEqual(plan.retentions, [])
})

test("La cartola admite dos giros de línea de distinto importe con la misma glosa y protege el giro idéntico", () => {
  const state = checking([])
  const giro = (amount: number) =>
    row("2026-11-05", "GIRO DESDE LINEA", amount, { direction: "credit", kind: "overdraft_draw" })
  const { p: duplicate } = propose(state, checkingDoc([giro(20_000), giro(20_000)]))
  const [first] = duplicate.reconcileInput.additions
  assert.equal(duplicate.reconcileInput.additions.length, 1)
  assert.throws(
    () => planBankReconciliation(state, { ...duplicate.reconcileInput, additions: [first, first] }, NOW),
    /duplicado/
  )

  const { p, plan } = propose(state, checkingDoc([giro(20_000), giro(35_000)]))
  assert.deepEqual(
    plan.additions.map((a) => [a.amount, a.isInternal, a.internalKind]),
    [[20_000, true, "overdraft_draw"], [35_000, true, "overdraft_draw"]]
  )
  assert.deepEqual(p.ambiguous, [])
})

test("Un pago de préstamo con importe cercano a una cuota ya vinculada queda para revisión sin crear ni anular cargos", () => {
  const { p, plan } = propose(
    checking([
      mov("cuota", "2026-11-05", "Pago cuota 3 de crédito de consumo", 120_000, {
        linked: true,
        installmentItemId: "item-3",
        installmentOnly: true,
      }),
    ]),
    checkingDoc([row("2026-11-05", "Pago Préstamo", 120_500)])
  )
  assert.deepEqual(plan.additions, [])
  assert.deepEqual(plan.retentions, [])
  assert.deepEqual(plan.corrections, [])
  assert.deepEqual(p.matched, [])
  assert.deepEqual(p.ambiguous.map((a) => a.rowIndex), [0])
})

test("Si dos compras compiten por un aviso del mismo importe, la de otro comercio no se lo lleva por aparecer primero", () => {
  const { p } = propose(
    checking([mov("cafe", "2026-11-05", "Café Lila", 12_000)]),
    checkingDoc([
      row("2026-11-05", "Farmacia Brisa", 12_000),
      row("2026-11-05", "Café Lila", 12_000),
    ])
  )
  assert.deepEqual(p.matched, [{ rowIndex: 1, transactionId: "cafe" }])
})

test("A cinco días un monto idéntico de otro comercio exige revisión aunque solo haya un aviso", () => {
  const { p, plan } = propose(
    checking([mov("aviso", "2026-11-09", "Café Lila", 12_000)]),
    checkingDoc([row("2026-11-04", "Farmacia Brisa", 12_000)])
  )
  assert.deepEqual(p.matched, [])
  assert.deepEqual(p.ambiguous[0]?.candidates.map(c => c.id), ["aviso"])
  assert.deepEqual(plan.retentions, [])
  assert.deepEqual(plan.additions, [])
})

test("Dos avisos indistinguibles no se resuelven por ID y no se anula ninguno", () => {
  const { p, plan } = propose(
    checking(["a", "b"].map(id => mov(id, "2026-11-05", "Café Lila", 12_000))),
    checkingDoc([row("2026-11-05", "Café Lila", 12_000)])
  )
  assert.deepEqual(p.matched, [])
  assert.deepEqual(p.ambiguous[0]?.candidates.map(c => c.id), ["a", "b"])
  assert.deepEqual(plan.retentions, [])
})

test("La línea admite otro giro con igual glosa aunque el primero ya esté registrado", () => {
  const { p, plan } = propose(
    checking([mov("giro", "2026-11-05", "Giro de línea", 10_000, {
      direction: "credit", isInternal: true, internalKind: "overdraft_draw", categoryId: null,
    })]),
    checkingDoc([row("2026-11-05", "Giro de línea", 11_000, {
      direction: "credit", kind: "overdraft_draw",
    })])
  )
  assert.deepEqual(p.ambiguous, [])
  assert.deepEqual(plan.additions.map(a => a.amount), [11_000])
})

test("un reverso dudoso no anula ambos avisos como retenciones y la vista previa identifica el elegido", () => {
  const state = checking([
    mov("a", "2026-11-04", "Café Lila", 10_000),
    mov("b", "2026-11-05", "Café Lila", 10_000),
  ])
  const { p, plan } = propose(state, checkingDoc([
    row("2026-11-03", "Taxi", 5_000),
    row("2026-11-06", "Café Lila", 10_000, { direction: "credit", kind: "reversal" }),
  ]))
  assert.deepEqual(plan.retentions, [])
  assert.deepEqual(p.ambiguous[0].candidates.map(c => c.id), ["a", "b"])
  const chosen = planBankReconciliation(state, {
    ...p.reconcileInput,
    additions: [...p.reconcileInput.additions, { ...p.ambiguous[0].addition!, reversalOfId: "b" }],
  }, NOW)
  assert.deepEqual(chosen.additions[1].reversedCharge, {
    date: "2026-11-05", description: "Café Lila", amount: 10_000, currency: "CLP",
  })
})

test("una nueva compra no corrige un cargo de un período ya conciliado", () => {
  const state = checking([mov("anterior", "2026-11-02", "Café Lila", 10_000, { origin: "statement" })])
  state.reconciledUntil = "2026-11-03T20:00:00Z"
  const { p, plan } = propose(state, checkingDoc([row("2026-11-04", "Café Lila", 10_300)]))
  assert.deepEqual(p.matched, [])
  assert.deepEqual(plan.corrections, [])
  assert.deepEqual(plan.additions.map(a => a.amount), [10_300])
})

const reversal = (date: string) => row(date, "Café", 10_000, { kind: "reversal", direction: "credit" })

test("dos reversos que compiten por un cargo se revisan sin importar el orden", () => {
  const state = checking(["03", "04", "08"].map(d => mov(d, "2026-11-" + d, "Café", 10_000)))
  const rows = [reversal("2026-11-05"), reversal("2026-11-09")]
  for (const order of [rows, [...rows].reverse()]) {
    const { p, plan } = propose(state, checkingDoc(order))
    assert.equal(p.ambiguous.length, 2)
    assert.deepEqual(plan.additions, [])
    assert.deepEqual(plan.retentions, [])
  }
})

test("dos abonos posibles no dejan que un reverso dudoso anule por retención", () => {
  const state = checking([
    mov("a", "2026-11-04", "Café", 10_000),
    mov("b", "2026-11-05", "Café", 10_000),
    mov("c", "2026-11-05", "Café", 9100, { direction: "credit" }),
    mov("d", "2026-11-06", "Café", 9200, { direction: "credit" }),
  ])
  const { p, plan } = propose(state, checkingDoc([row("2026-11-03", "Bus", 1000), reversal("2026-11-06")]))
  assert.deepEqual(plan.retentions, [])
  assert.deepEqual(p.ambiguous[0].candidates.map(c => c.id), ["a", "b"])
})

test("compra y reverso del corte no incluyen otra vez el cargo anulado", () => {
  const date = "2026-11-10"
  const { p, plan } = propose(checking([mov("cargo", date, "Café", 10_000)]),
    checkingDoc([row(date, "Café", 10_000), reversal(date)]))
  assert.deepEqual(p.reconcileInput.includedSameDayIds, [])
  assert.equal(plan.additions[0].reversalOfId, "cargo")
})

test("Dos compras nuevas de distinto monto en el mismo comercio entran juntas aunque pasen cinco días", () => {
  const rows = [row("2026-11-05", "Café", 8000), row("2026-11-10", "Café", 10000)]
  for (const order of [rows, [...rows].reverse()]) {
    const { p, plan } = propose(checking([]), checkingDoc(order))
    assert.deepEqual(plan.additions.map(a => a.amount), order.map(r => r.amount))
    assert.deepEqual(p.ambiguous, [])
  }
})

test("Un reverso con dos abonos iguales al corte permite escoger el existente sin anular el cargo", () => {
  const date = "2026-11-10"
  const state = checking([
    mov("cargo", date, "Café", 10000),
    ...["a", "b"].map(id => mov(id, date, "Café", 10000, { direction: "credit", creditKind: "reversal" })),
  ])
  const { p, plan } = propose(state, checkingDoc([reversal(date)]))
  assert.deepEqual(p.ambiguous[0].candidates.map(c => c.id), ["a", "b"])
  assert.ok(p.ambiguous[0].candidates.every(c => c.direction === "credit"))
  assert.deepEqual(plan.additions, [])
  assert.deepEqual(plan.retentions, [])
  assert.deepEqual(plan.replayedIds.sort(), ["a", "b", "cargo"])
})

test("Dos reversos del corte pueden usar el único abono una vez y agregar el segundo con evidencia", () => {
  const date = "2026-11-10"
  const state = checking([mov("abono", date, "Café", 10000, { direction: "credit", creditKind: "reversal" })])
  const { p } = propose(state, checkingDoc([reversal(date), reversal(date)]))
  assert.equal(p.ambiguous.length, 2)
  for (const a of p.ambiguous) {
    assert.deepEqual(a.candidates.map(c => c.id), ["abono"])
    assert.ok(a.addition)
    const plan = planBankReconciliation(state, {
      ...p.reconcileInput,
      includedSameDayIds: ["abono"],
      excludedSameDayIds: [],
      additions: [a.addition],
    }, NOW)
    assert.equal(plan.additions.length, 1)
    assert.equal(plan.additions[0].reversalOfId, undefined)
    assert.deepEqual(plan.replayedIds, [])
  }
})

const atCut = "2026-11-10"
const refundAtCut = () => mov("reembolso", atCut, "Transferencia demo recibida", 20_000, {
  categoryId: null, direction: "credit", creditKind: "reimbursement", reimbursementAmount: 20_000,
  bucketId: null,
})

test("Una transferencia recibida no se declara propia por la glosa y permite conservar el reembolso de la cena", () => {
  const state = checking([
    refundAtCut(), mov("cena", atCut, "Cena compartida", 60_000, { reimbursementAmount: 20_000 }),
  ])
  for (const kind of ["own_transfer", "income"] as const) {
    const p = proposeReconciliation(state, "cuenta", checkingDoc([
      row(atCut, "Transferencia recibida", 20_000, { kind, direction: "credit" }),
      row(atCut, "Cena compartida", 60_000),
    ]))
    const parsed = reconciliationProposalSchema.parse(p)
    const [choice] = parsed.ambiguous
    assert.equal(choice.reason, "transfer_kind")
    assert.equal(choice.candidates[0].creditKind, "reimbursement")
    assert.equal(choice.candidates[0].id, "reembolso")
    assert.ok(choice.transferOptions)
    assert.deepEqual(p.reconcileInput.additions, [])
    const plan = planBankReconciliation(state, {
      ...p.reconcileInput, includedSameDayIds: ["cena", "reembolso"], excludedSameDayIds: [],
    }, NOW)
    assert.deepEqual([plan.additions, plan.corrections, plan.replayedIds, plan.retentions], [[], [], [], []])
  }
})

test("Un abono sin contraparte permite confirmar un reembolso o un traspaso antes de aplicarlo", () => {
  const state = checking([])
  const { p, plan } = propose(state, checkingDoc([
    row(atCut, "Transferencia recibida", 20_000, { direction: "credit", kind: "own_transfer" }),
  ]))
  assert.deepEqual(plan.additions, [])
  const options = p.ambiguous[0].transferOptions!
  assert.equal(options.reimbursement.creditKind, "reimbursement")
  assert.equal(options.ownTransfer?.internalKind, "own_transfer")
  for (const addition of Object.values(options)) {
    const next = planBankReconciliation(state, { ...p.reconcileInput, additions: [addition] }, NOW)
    assert.equal(next.additions.length, 1)
  }
})

test("Un abono antiguo del corte sin caja se proyecta una sola vez si la cartola no lo incluye", () => {
  const refund = refundAtCut()
  const { plan, p } = propose(checking([refund]), checkingDoc([]))
  assert.deepEqual(plan.replayedIds, [refund.id])
  assert.equal(plan.projectedBuckets[0].available, 420_000)
  assert.equal(plan.inferredCash?.[0].description, refund.description)
  assert.equal(refund.bucketId, null)
  const included = planBankReconciliation(checking([refund]), {
    ...p.reconcileInput, includedSameDayIds: [refund.id], excludedSameDayIds: [],
  }, NOW)
  assert.deepEqual(included.replayedIds, [])
  assert.equal(included.projectedBuckets[0].available, 400_000)
})

test("Sin caja para un pago interno se identifica el movimiento y se pide una cartola más reciente", () => {
  const unknown = mov("id-privado", atCut, "Pago de la línea", 42_000, { isInternal: true, bucketId: null })
  assert.throws(() => propose(checking([unknown]), checkingDoc([])), (e: Error) =>
    e.message.includes("Pago de la línea") && e.message.includes(atCut) &&
    e.message.includes("cartola") && !e.message.includes(unknown.id))
})

test("El aviso con otra fecha dentro de cinco días también se puede elegir sin duplicar el saldo", () => {
  const state = checking([{
    ...refundAtCut(), date: "2026-11-10", bucketId: "cash", categoryId: "gasto",
  }])
  const { p } = propose(state, checkingDoc([
    row("2026-11-05", "Transferencia recibida", 20_000, { kind: "transfer", direction: "credit" }),
  ]))
  assert.equal(p.ambiguous[0].candidates[0]?.id, "reembolso")
  const plan = planBankReconciliation(state, {
    ...p.reconcileInput, excludedSameDayIds: [],
    corrections: [{
      transactionId: "reembolso", date: "2026-11-05", amount: 20_000, currency: "CLP",
      description: "Transferencia demo recibida", categoryId: "gasto", evidence: "Fecha del banco",
    }],
  }, NOW)
  assert.equal(plan.projectedBuckets[0].available, 400_000)
  assert.deepEqual(plan.replayedIds, [])
})

test("Confirmar una transferencia como ingreso respeta el vínculo con el único sueldo programado", () => {
  const state = checking([])
  state.incomeSources = [{
    id: "mensual", categoryId: "sueldo", name: "Sueldo", dayOfMonth: 10,
    startsOn: "2026-11-01", endsOn: null, amounts: [], amount: 20_000, currency: "CLP",
  }]
  const { p } = propose(state, checkingDoc([
    row(atCut, "Transferencia recibida", 20_000, { kind: "transfer", direction: "credit" }),
  ]))
  assert.equal(p.ambiguous[0].transferOptions?.income?.incomeSourceId, "mensual")
  assert.equal(p.ambiguous[0].transferOptions?.reimbursement.incomeSourceId, undefined)
})

test("Una transferencia genérica a una tarjeta pide revisión sin inventar un pago interno", () => {
  const { p } = propose(card([]), cardDoc([
    row(atCut, "Transferencia recibida", 20_000, { kind: "transfer", direction: "credit" }),
  ]))
  assert.equal(p.ambiguous[0].reason, "transfer_kind")
  assert.ok(p.ambiguous[0].transferOptions?.reimbursement)
  assert.equal(p.ambiguous[0].transferOptions?.ownTransfer, undefined)
})

test("El pago de tarjeta ya registrado es candidato al abono y el corte lo cuenta una sola vez", () => {
  const state = card([mov("pago", atCut, "Pago tarjeta", 20_000, {
    isInternal: true, internalKind: "card_payment", direction: "credit", categoryId: null,
  })])
  const doc = cardDoc([row(atCut, "Transferencia recibida", 20_000, { direction: "credit", kind: "transfer" })])
  doc.buckets[0].used = 400_000
  doc.buckets[0].available = 600_000
  const { p } = propose(state, doc)
  const [existing] = p.ambiguous[0].candidates
  assert.equal(existing?.internalKind, "card_payment")
  const plan = planBankReconciliation(state, {
    ...p.reconcileInput, includedSameDayIds: [existing.id], excludedSameDayIds: [],
  }, NOW)
  assert.equal(plan.projectedBuckets[0].available, 600_000)
  assert.deepEqual(plan.additions, [])
})
