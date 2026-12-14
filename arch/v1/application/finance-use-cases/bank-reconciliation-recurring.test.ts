import assert from "node:assert/strict"
import test from "node:test"
import {
  bankReconciliationSchema,
  reconciliationPreviewSchema,
  type BankReconciliationInput,
} from "../../../../lib/schemas/bank-reconciliation.ts"
import {
  StalePreviewError,
  type BankReconciliationStore,
  type ReconciliationRecurringTemplate,
  type ReconciliationState,
} from "../../domain/finance/bank-reconciliation.domain.ts"
import {
  planBankReconciliation,
  reconcileBankAccount,
} from "./bank-reconciliation.ts"

const now = new Date("2030-06-01T12:00:00Z")
const seguro: ReconciliationRecurringTemplate = {
  id: "seguro",
  userId: "usuario",
  accountId: "cuenta",
  categoryId: "seguros",
  label: "Mi póliza",
  description: "Seguro 360",
  baseAmount: "10000",
  currency: "CLP",
  tolerancePct: 5,
  direction: "debit",
  periodicity: "monthly",
  dayOfMonth: 15,
  startDate: "2030-01-15",
  endDate: null,
  isActive: true,
  url: null,
  transactions: [],
}
const cargo: BankReconciliationInput["additions"][number] = {
  date: "2030-04-14",
  description: "Cargo Seguro 360",
  amount: 10_500,
  currency: "CLP",
  direction: "debit",
  isInternal: false,
  categoryId: null,
  evidence: "Fila 1",
}
const input: BankReconciliationInput = {
  accountId: "cuenta",
  source: "Cartola de prueba",
  snapshotAt: "2030-05-31T20:00:00Z",
  includedSameDayIds: [],
  buckets: [
    { kind: "cash", currency: "CLP", limit: 0, used: 0, available: 9000 },
  ],
  corrections: [],
  additions: [cargo],
}

function state(templates = [seguro]): ReconciliationState {
  return {
    accountType: "checking",
    buckets: [
      { id: "caja", kind: "cash", currency: "CLP", reconciledAt: null },
    ],
    categories: [
      { id: "seguros", type: "expense" },
      { id: "otra", type: "expense" },
    ],
    movements: [],
    recurringTemplates: templates,
  }
}

function plan(templates = [seguro], additions = [cargo]) {
  return planBankReconciliation(state(templates), { ...input, additions }, now)
    .additions
}

test("el cargo único de cartola salda el período con la glosa, fecha y monto reales y la categoría del seguro", () => {
  assert.deepEqual(plan(), [
    {
      ...cargo,
      bucketId: "caja",
      categoryId: "seguros",
      recurringTemplateId: "seguro",
      periodKey: "2030-04",
    },
  ])
  assert.equal(cargo.categoryId, null)
})

test("un cargo al inicio del mes puede pagar el día 31 anterior, y dos meses distintos no compiten", () => {
  const additions = plan(
    [{ ...seguro, dayOfMonth: 31 }],
    [
      { ...cargo, date: "2030-04-01", categoryId: "seguros" },
      { ...cargo, date: "2030-05-01" },
    ]
  )
  assert.deepEqual(
    additions.map((a) => a.periodKey),
    ["2030-03", "2030-04"]
  )
})

test("otra categoría elegida, monto fuera del 5 %, glosa distinta, abono o traspaso conservan el alta sin vínculo", () => {
  for (const change of [
    { categoryId: "otra" },
    { amount: 10_501 },
    { amount: 9_499 },
    { description: "Seguro 720" },
    { direction: "credit", creditKind: "reimbursement" },
    { isInternal: true, internalKind: "own_transfer" },
  ] as const) {
    const row = { ...cargo, ...change }
    assert.deepEqual(plan([seguro], [row]), [{ ...row, bucketId: "caja" }])
  }
})

test("el seguro solo reclama cargos en su cuenta, moneda, vigencia y ventana de vencimiento", () => {
  for (const change of [
    { accountId: "otra" },
    { currency: "USD" },
    { isActive: false },
    { dayOfMonth: 30 },
    { startDate: "2030-05-15" },
    { endDate: "2030-04-10" },
    { description: "" },
  ] as const) {
    assert.equal(
      plan([{ ...seguro, ...change }])[0].recurringTemplateId,
      undefined
    )
  }
})

test("dos plantillas o dos períodos quincenales compatibles dejan el cargo sin vincular", () => {
  assert.equal(
    plan([seguro, { ...seguro, id: "otro" }])[0].recurringTemplateId,
    undefined
  )
  assert.equal(
    plan([
      {
        ...seguro,
        periodicity: "biweekly",
        startDate: "2030-04-07",
        dayOfMonth: null,
      },
    ])[0].recurringTemplateId,
    undefined
  )
})

test("dos cargos que compiten por abril no se vinculan, aunque uno también calce con otro seguro", () => {
  const rows = [cargo, { ...cargo, date: "2030-04-21", amount: 10_000 }]
  for (const templates of [
    [seguro],
    [seguro, { ...seguro, id: "otro", tolerancePct: 0 }],
  ]) {
    for (const order of [rows, [...rows].reverse()]) {
      assert.deepEqual(
        plan(templates, order).map((a) => a.recurringTemplateId),
        [undefined, undefined]
      )
    }
  }
})

test("solo el pendiente generado admite el cargo, sin pisar movimientos reales ni marcas de pago", () => {
  const template = {
    ...seguro,
    transactions: [{ id: "previo", periodKey: "2030-04" }],
  }
  for (const [status, origin, expected] of [
    ["pending", "system", "seguro"],
    ["confirmed", "system", undefined],
    ["confirmed", "email", undefined],
    ["confirmed", "statement", undefined],
    ["pending", "email", undefined],
  ] as const) {
    const data = state([template])
    data.movements.push({
      ...cargo,
      id: "previo",
      status,
      origin,
      date: "2030-04-21",
      updatedAt: now.toISOString(),
      description: seguro.label,
      amount: 10_000,
      categoryId: "seguros",
      bucketId: null,
      linked: true,
      recurringOnly: true,
      bankReceivedAt: null,
      reimbursementAmount: 0,
    })
    const result = planBankReconciliation(data, input, now)
    assert.equal(result.additions[0].recurringTemplateId, expected)
    assert.equal(result.corrections.length, 0)
  }
  // La plantilla cambió de cuenta, el pago sigue en la anterior.
  assert.equal(plan([template])[0].recurringTemplateId, undefined)
})

test("el vínculo se ve al previsualizar y confirmar, y caduca si cambia la plantilla o se ocupa el período", async () => {
  const data = state()
  let writes = 0
  const bankReconciliation: BankReconciliationStore = {
    withUserLock: async (_, fn) =>
      fn({
        findReceipt: async () => null,
        loadState: async () => ({
          state: data,
          version: {},
          beforeBuckets: [],
        }),
        async apply(_user, _input, plan) {
          writes++
          return { ...plan, dryRun: false }
        },
      }),
  }
  const deps = {
    bankReconciliation,
    installments: { listActiveByAccount: async () => [] },
  }
  const run = async (token?: string) =>
    reconciliationPreviewSchema.parse(
      await reconcileBankAccount(deps, "usuario", input, token, now)
    )
  const preview = await run()
  assert.equal(preview.additions[0].recurringTemplateId, "seguro")
  assert.equal(preview.additions[0].periodKey, "2030-04")
  assert.equal(writes, 0)
  for (const injected of [
    { recurringTemplateId: "otro" },
    { periodKey: "2030-05" },
  ]) {
    assert.equal(
      bankReconciliationSchema.safeParse({
        ...input,
        additions: [{ ...cargo, ...injected }],
      }).success,
      false
    )
  }
  data.recurringTemplates = [{ ...seguro, tolerancePct: 4 }]
  await assert.rejects(run(preview.previewToken), StalePreviewError)
  data.recurringTemplates = [
    { ...seguro, transactions: [{ id: "pago", periodKey: "2030-04" }] },
  ]
  await assert.rejects(run(preview.previewToken), StalePreviewError)
  assert.equal(writes, 0)
  data.recurringTemplates = [seguro]
  assert.deepEqual(
    (await run(preview.previewToken)).additions,
    preview.additions
  )
  assert.equal(writes, 1)
})

const aviso = {
  id: "aviso",
  date: "2030-04-01",
  description: "Aviso provisional",
  amount: 11_000,
  currency: "CLP",
  direction: "debit",
  categoryId: null,
  bucketId: "caja",
  status: "confirmed",
  isInternal: false,
  origin: "email",
  bankReceivedAt: "2030-04-01T14:00:00Z",
  linked: false,
  reimbursementAmount: 0,
  updatedAt: now.toISOString(),
}
const correccion: BankReconciliationInput["corrections"][number] = {
  transactionId: aviso.id,
  date: cargo.date,
  description: cargo.description,
  amount: 10_300,
  currency: "CLP",
  categoryId: null,
  evidence: cargo.evidence,
}
const corregir: BankReconciliationInput = {
  ...input,
  corrections: [correccion],
  additions: [],
}

test("el aviso de 11.000 corregido a 10.300 salda el seguro de 10.000 ±5 % con los datos definitivos y conserva el original", () => {
  const data = state([
    {
      ...seguro,
      transactions: [{ id: "compromiso", periodKey: "2030-04" }],
    },
  ])
  data.movements.push(aviso, {
    ...aviso,
    id: "compromiso",
    origin: "system",
    status: "pending",
    amount: 10_000,
    date: "2030-04-15",
    description: seguro.label,
    categoryId: seguro.categoryId,
    linked: true,
    recurringOnly: true,
  })
  const plan = planBankReconciliation(data, corregir, now)
  assert.equal(plan.additions.length, 0)
  assert.deepEqual(plan.corrections[0].before, aviso)
  const preview = reconciliationPreviewSchema.parse({
    ...plan,
    dryRun: true,
    beforeBuckets: [],
  })
  const after = preview.corrections[0].after
  assert.equal(after.recurringTemplateId, seguro.id)
  assert.equal(after.periodKey, "2030-04")
  assert.equal(after.id, aviso.id)
  assert.equal(after.origin, aviso.origin)
  assert.equal(after.categoryId, seguro.categoryId)
  assert.equal(after.amount, correccion.amount)
  assert.equal(after.date, correccion.date)
  assert.equal(after.description, correccion.description)
  assert.equal(preview.corrections[0].before.amount, 11_000)
})

test("un alta y un aviso corregido que compiten por el mismo seguro quedan ambos sin vínculo", () => {
  const data = state()
  data.movements.push(aviso)
  const plan = planBankReconciliation(
    data,
    {
      ...corregir,
      additions: [{ ...cargo, date: "2030-04-21" }],
    },
    now
  )
  assert.equal(plan.additions[0].recurringTemplateId, undefined)
  assert.equal(plan.corrections[0].after.recurringTemplateId, undefined)
})

test("dos avisos corregidos no se disputan abril y sí pueden saldar meses distintos", () => {
  const data = state()
  data.movements.push(aviso, { ...aviso, id: "segundo" })
  const periods = (date: string) =>
    planBankReconciliation(
      data,
      {
        ...corregir,
        corrections: [
          correccion,
          { ...correccion, transactionId: "segundo", date },
        ],
      },
      now
    ).corrections.map((c) => c.after.periodKey)
  assert.deepEqual(periods("2030-04-16"), [undefined, undefined])
  assert.deepEqual(periods("2030-05-16"), ["2030-04", "2030-05"])
})

test("una corrección conserva otra categoría, reembolsos y vínculos previos y no vincula una glosa o monto final incompatible", () => {
  for (const change of [
    { categoryId: "otra" },
    { amount: 10_501 },
    { description: "Seguro 720" },
    { date: "2030-04-01" },
  ]) {
    const data = state()
    data.movements.push({ ...aviso, ...correccion })
    const result = planBankReconciliation(
      data,
      {
        ...corregir,
        corrections: [{ ...correccion, ...change }],
      },
      now
    )
    assert.equal(result.corrections[0].after.recurringTemplateId, undefined)
  }
  for (const change of [
    { linked: true, recurringOnly: true },
    { linked: true, installmentItemId: "cuota" },
    { reimbursementAmount: 500 },
    { origin: "legacy" },
  ]) {
    const data = state()
    data.movements.push({ ...aviso, amount: correccion.amount, ...change })
    const result = planBankReconciliation(data, corregir, now)
    assert.equal(result.corrections[0].after.recurringTemplateId, undefined)
  }
})
