import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { calculateFinancialOverview } from "../../../../lib/financial-health.ts"
import {
  reconciliationProposalSchema,
  type StatementDocument,
} from "../../../../lib/schemas/bank-reconciliation.ts"
import type { ReconciliationMovement, ReconciliationState } from "../../domain/finance/bank-reconciliation.domain.ts"
import type { Transaction } from "../../domain/finance/finance.domain.ts"
import { Money } from "../../domain/finance/money.ts"
import { planBankReconciliation } from "./bank-reconciliation.ts"
import { categorizeTransaction } from "./categorize-transaction-use-case.ts"
import { accountCash, accountCustody } from "./financial-position.ts"
import { proposeReconciliation } from "./propose-reconciliation.ts"
import { deleteTransaction, updateTransaction } from "./update-transaction-use-case.ts"

const AHORA = new Date("2026-12-22T15:00:00Z")
const CORTE = "2026-12-20T18:00:00-03:00"

type Salud = { banco: number; propia: number; linea: number }
function restriccionesSalud(entrada: Salud, salida: { neta: number; estado: string; liquidez: string }) {
  const errores: string[] = []
  if (salida.neta + entrada.linea !== entrada.propia) errores.push("La posición neta debe salir de la caja propia")
  if (entrada.propia < entrada.linea && salida.estado !== "en_deficit") errores.push("Falta plata propia y no lo avisa")
  const signo = entrada.propia < entrada.linea ? "negative" : entrada.propia > entrada.linea ? "positive" : "zero"
  if (salida.liquidez !== signo) errores.push("El signo de la liquidez no corresponde")
  return errores
}

test("Modelo · la salud mira la caja propia y no el saldo con plata ajena", () => {
  const entrada = { banco: 4_700_000, propia: -300_000, linea: 0 }
  if (!isDeepStrictEqual(restriccionesSalud(entrada, { neta: -300_000, estado: "en_deficit", liquidez: "negative" }), []))
    throw new Error("El ejemplo acordado fue rechazado")
  if (!isDeepStrictEqual(restriccionesSalud(entrada, { neta: 4_700_000, estado: "sano", liquidez: "positive" }), [
    "La posición neta debe salir de la caja propia",
    "Falta plata propia y no lo avisa",
    "El signo de la liquidez no corresponde",
  ])) throw new Error("Aceptó contar la plata ajena como propia")
})

test("Dado un banco con 4.700.000 y 5.000.000 ajenos, cuando miro mi salud con la línea en 0, entonces estoy en déficit de 300.000 aunque el plan esté sano", () => {
  const leer = ({ banco, propia, linea }: Salud) =>
    calculateFinancialOverview({
      income: 1_000_000, spent: 100_000, cash: banco, overdraftDebt: linea,
      ownCash: propia, thirdPartyFunds: banco - propia,
    })
  const salud = (caso: Salud) => {
    const { status, liquidity } = leer(caso)
    return { neta: liquidity.netPosition, estado: status, liquidez: liquidity.status }
  }
  for (const caso of [
    { banco: 4_700_000, propia: -300_000, linea: 0 },
    { banco: 4_700_000, propia: -1, linea: 0 },
    { banco: 4_700_000, propia: 0, linea: 0 },
    { banco: 4_700_000, propia: 1, linea: 0 },
    { banco: 4_700_000, propia: 200_000, linea: 200_001 },
    { banco: 4_700_000, propia: -300_000, linea: 50_000 },
  ]) {
    const salida = salud(caso)
    assert.deepEqual(restriccionesSalud(caso, salida), [], JSON.stringify(caso))
  }
  const { planStatus, status, liquidity } = leer({ banco: 4_700_000, propia: -300_000, linea: 0 })
  assert.deepEqual([planStatus, status], ["sano", "en_deficit"])
  assert.deepEqual(
    [liquidity.cash, liquidity.ownCash, liquidity.thirdPartyFunds, liquidity.netPosition],
    [4_700_000, -300_000, 5_000_000, -300_000]
  )
})

type Accion = "editar" | "borrar" | "categorizar" | "descategorizar"
async function intentar(direction: "credit" | "debit", accion: Accion) {
  const cambios: string[] = []
  const movimiento: Transaction = {
    id: "t", userId: "u1", accountId: "a1", categoryId: null, date: new Date("2026-12-10T00:00:00Z"),
    description: "Transferencia de Ana", amount: Money.of(100, "CLP"), direction, status: "confirmed",
    isInternal: true, internalKind: "third_party", externalId: null,
  }
  const cambiar = (que: string) => async () => {
    cambios.push(que)
    return movimiento
  }
  const deps = {
    accounts: { findById: async () => ({ id: "a1", userId: "u1", provider: "manual" }) },
    categories: { findById: async (id: string) => ({ id, userId: "u1" }) },
    transactions: {
      findById: async () => movimiento,
      update: cambiar("editar"),
      delete: cambiar("borrar"),
      setCategory: cambiar("categorizar"),
    },
  } as unknown as Parameters<typeof updateTransaction>[0] & Parameters<typeof categorizeTransaction>[0]
  const editar = { transactionId: "t", description: "Otra glosa", amount: 100, direction, categoryId: null }
  const correr = {
    editar: () => updateTransaction(deps, "u1", editar),
    borrar: () => deleteTransaction(deps, "u1", "t"),
    categorizar: () => categorizeTransaction(deps, "u1", "t", "c-hogar"),
    descategorizar: () => categorizeTransaction(deps, "u1", "t", null),
  }[accion]
  const error = await correr().then(() => null, (e: Error) => e.name)
  return { error, cambios }
}

for (const accion of ["editar", "borrar", "categorizar", "descategorizar"] as const)
  test(`Dado un movimiento que está en un fondo de terceros, cuando intento ${accion} el movimiento, entonces se rechaza hasta quitarlo del fondo`, async () => {
    for (const direction of ["credit", "debit"] as const) {
      assert.deepEqual(await intentar(direction, accion), { error: "ThirdPartyMovementLockedError", cambios: [] }, direction)
    }
  })

type Fila = StatementDocument["rows"][number]
const guardado = (over: Partial<ReconciliationMovement> = {}): ReconciliationMovement => ({
  id: "ajeno",
  date: "2026-12-10",
  description: "Depósito Ana Pérez",
  amount: 4_000_000,
  currency: "CLP",
  direction: "credit",
  categoryId: null,
  bucketId: "cash",
  status: "confirmed",
  isInternal: true,
  internalKind: "third_party",
  creditKind: null,
  bankReceivedAt: null,
  linked: false,
  reimbursementAmount: 0,
  updatedAt: "2026-12-10T00:00:00Z",
  origin: "email",
  ...over,
})
const devolucion = (over: Partial<ReconciliationMovement> = {}) =>
  guardado({ direction: "debit", description: "Pago Ana Pérez", ...over })
const fila = (over: Partial<Fila> = {}): Fila => ({
  date: "2026-12-10", description: "DEPOSITO ANA PEREZ", amount: 4_000_000, currency: "CLP",
  direction: "credit", kind: "income", ...over,
})
const filaCargo = (over: Partial<Fila> = {}) =>
  fila({ direction: "debit", kind: "purchase", description: "PAGO ANA PEREZ", ...over })
const estado = (movements: ReconciliationMovement[]): ReconciliationState => ({
  accountType: "checking",
  reconciledUntil: null,
  buckets: [
    { id: "cash", kind: "cash", currency: "CLP", reconciledAt: null },
    { id: "od", kind: "overdraft", currency: "CLP", reconciledAt: null },
  ],
  movements,
  categories: [{ id: "gasto", type: "expense" }, { id: "sueldo", type: "income" }],
})
const cartola = (rows: Fila[]): StatementDocument => ({
  snapshotAt: CORTE,
  source: "Cartola corriente",
  buckets: [
    { kind: "cash", currency: "CLP", limit: 0, used: 0, available: 5_000_000 },
    { kind: "overdraft", currency: "CLP", limit: 500_000, used: 0, available: 500_000 },
  ],
  rows,
})
const proponer = (movements: ReconciliationMovement[], rows: Fila[]) => {
  const p = proposeReconciliation(estado(movements), "corriente", cartola(rows))
  reconciliationProposalSchema.parse(p)
  return p
}
const resumir = (movements: ReconciliationMovement[], rows: Fila[]) => {
  const p = proponer(movements, rows)
  return {
    emparejados: p.matched.map((x) => x.transactionId),
    ofrecidos: p.ambiguous.flatMap((a) => a.candidates.map((c) => c.id)),
    altas: p.reconcileInput.additions.length,
  }
}
const emparejados = (movements: ReconciliationMovement[], rows: Fila[]) => resumir(movements, rows).emparejados
type Resumen = ReturnType<typeof resumir>

function restriccionesCartola(entrada: { guardados: string[]; dudosa: boolean }, salida: Resumen) {
  const errores: string[] = []
  if (salida.altas > 0) errores.push("Propuso crear de nuevo un movimiento que ya está")
  for (const id of entrada.guardados) {
    const veces = salida.emparejados.filter((x) => x === id).length
    if (veces > 1) errores.push(`${id} quedó emparejado dos veces`)
    if (veces === 0 && !entrada.dudosa) errores.push(`${id} no se emparejó`)
    if (veces === 0 && entrada.dudosa && !salida.ofrecidos.includes(id)) errores.push(`${id} no se ofrece como candidato`)
  }
  return errores
}

test("Modelo · la cartola reconoce la plata ajena ya guardada y no la crea de nuevo", () => {
  const clara = { guardados: ["ajeno"], dudosa: false }
  if (!isDeepStrictEqual(restriccionesCartola(clara, { emparejados: ["ajeno"], ofrecidos: [], altas: 0 }), []))
    throw new Error("Par válido rechazado")
  if (!isDeepStrictEqual(restriccionesCartola({ ...clara, dudosa: true }, { emparejados: [], ofrecidos: ["ajeno"], altas: 0 }), []))
    throw new Error("Candidato válido rechazado")
  if (!isDeepStrictEqual(restriccionesCartola(clara, { emparejados: [], ofrecidos: [], altas: 1 }), [
    "Propuso crear de nuevo un movimiento que ya está",
    "ajeno no se emparejó",
  ])) throw new Error("Aceptó un alta duplicada")
})

test("Dado un abono o cargo guardado en un fondo, cuando la cartola lo trae con el mismo monto y texto a 5 días o menos, entonces se empareja y no se crea otro", () => {
  for (const [movimiento, linea] of [
    [guardado(), fila()],
    [guardado(), fila({ kind: "reimbursement" })],
    [devolucion(), filaCargo()],
  ] as const)
    for (const date of ["2026-12-05", "2026-12-10", "2026-12-15"]) {
      const salida = resumir([movimiento], [{ ...linea, date }])
      assert.deepEqual(
        restriccionesCartola({ guardados: ["ajeno"], dudosa: false }, salida),
        [],
        `${linea.kind} del ${date}`
      )
    }
})

test("Dado un abono guardado en un fondo, cuando la cartola trae una transferencia de origen incierto, entonces se ofrece ese abono y no se crea otro", () => {
  for (const [descripcion, kind] of [
    ["DEPOSITO ANA PEREZ", "transfer"],
    ["TRANSFERENCIA RECIBIDA", "transfer"],
    ["TRANSFERENCIA RECIBIDA", "income"],
    ["TRANSFERENCIA RECIBIDA", "reimbursement"],
  ] as const) {
    const salida = resumir([guardado()], [fila({ kind, description: descripcion, date: "2026-12-15" })])
    assert.deepEqual(
      restriccionesCartola({ guardados: ["ajeno"], dudosa: true }, salida),
      [],
      `${kind}: ${descripcion}`
    )
  }
})

test("Dado un abono guardado en un fondo, cuando la fila es de otro monto, otro texto, otro sentido o está a 6 días, entonces no se empareja sola", () => {
  for (const [caso, over] of [
    ["un peso más", { amount: 4_000_001 }],
    ["otro texto", { description: "DEPOSITO BERTA SOTO" }],
    ["un cargo", { direction: "debit", kind: "purchase" }],
    ["a 6 días", { date: "2026-12-16" }],
  ] as [string, Partial<Fila>][])
    assert.deepEqual(emparejados([guardado()], [fila(over)]), [], caso)
})

const receipt = guardado({ origin: "receipt", date: "2026-12-12" })
const corregido = () =>
  planBankReconciliation(estado([receipt]), proponer([receipt], [fila()]).reconcileInput, AHORA).corrections

test("Dado un abono anotado con comprobante, cuando la cartola lo trae, entonces queda confirmado con la fecha del banco, el mismo monto y dentro del fondo", () => {
  assert.deepEqual(emparejados([receipt], [fila()]), ["ajeno"])
  const [{ after }] = corregido()
  assert.deepEqual(
    [after.id, after.date, after.amount, after.currency, after.internalKind],
    ["ajeno", "2026-12-10", 4_000_000, "CLP", "third_party"]
  )
})

test("Dado un abono de un fondo que la cartola confirma, cuando reviso la vista previa, entonces antes y después siguen marcados como internos", () => {
  const internos = () => corregido().map(({ before, after }) => [before.isInternal, after.isInternal])
  assert.deepEqual(internos(), [[true, true]])
})

test("Dado un movimiento de un fondo, cuando una corrección de la cartola le cambia el monto o la moneda, entonces se rechaza", () => {
  const corregir = (over: { amount?: number; currency?: "CLP" | "USD" }) => {
    const base = proponer([], []).reconcileInput
    const correction = {
      transactionId: "ajeno", date: "2026-12-10", description: "Depósito Ana Pérez", amount: 4_000_000,
      currency: "CLP" as const, categoryId: null, evidence: "fila 1", ...over,
    }
    try {
      planBankReconciliation(estado([receipt]), { ...base, corrections: [correction] }, AHORA)
      return "aceptada"
    } catch (error) {
      return (error as Error).name
    }
  }
  assert.deepEqual(corregir({}), "aceptada")
  assert.deepEqual(corregir({ amount: 4_000_001 }), "EmailSetupStateError")
  assert.deepEqual(corregir({ amount: 3_999_999 }), "EmailSetupStateError")
  assert.deepEqual(corregir({ currency: "USD" }), "EmailSetupStateError")
})

test("Dada una devolución de un fondo que la cartola no trae, cuando se revisan los avisos sin par, entonces no se ofrece anularla", () => {
  const avisos = (movements: ReconciliationMovement[]) =>
    (proponer(movements, [filaCargo({ date: "2026-12-01", description: "COPEC", amount: 20_000 })]).retentionNotices ?? [])
      .map((n) => n.before.id)
  const comun = devolucion({ id: "comun", isInternal: false, internalKind: null, categoryId: "gasto" })
  assert.deepEqual(avisos([devolucion(), devolucion({ id: "a-mano", origin: "legacy" }), comun]), ["comun"])
})

test("Dado un movimiento de un fondo posterior al corte, cuando se concilia, entonces el cargo baja la caja y el abono la sube, y el abono anotado con comprobante no se suma dos veces", () => {
  const cajaTras = (movements: ReconciliationMovement[]) =>
    planBankReconciliation(estado(movements), proponer(movements, []).reconcileInput, AHORA)
      .projectedBuckets.map((b) => b.available)
  const despues = { date: "2026-12-21" }
  assert.deepEqual(cajaTras([]), [5_000_000, 500_000])
  assert.deepEqual(cajaTras([guardado({ ...despues, amount: 700_000 })]), [5_700_000, 500_000])
  assert.deepEqual(cajaTras([devolucion({ ...despues, amount: 700_000 })]), [4_300_000, 500_000])
  assert.deepEqual(cajaTras([guardado({ ...despues, amount: 700_000, origin: "receipt" })]), [5_000_000, 500_000])
})

test("Dada una devolución del día del corte sin saldo asociado, cuando la cartola no la incluye, entonces se concilia y baja la caja", () => {
  const delDia = devolucion({ date: "2026-12-20", amount: 700_000, bucketId: null })
  const caja = () =>
    planBankReconciliation(estado([delDia]), proponer([delDia], []).reconcileInput, AHORA).projectedBuckets[0].available
  assert.deepEqual(caja(), 4_300_000)
})

test("Dada una billetera en negativo tras devolver un abono aún no reflejado, cuando miro mi caja, entonces queda en cero y no aparece una línea en uso", () => {
  const cifras = () => {
    const billetera = { id: "w", accountType: "wallet" as const, currency: "USD" as const, balance: Money.of(-100, "USD") }
    const registro = (kind: "received" | "returned", origin: "receipt" | "statement") => ({
      id: kind, fundId: "f", transactionId: kind, kind, amount: Money.of(100, "USD"), date: "2026-12-10", description: "",
      evidence: "x", channel: "app" as const, origin, createdAt: AHORA, voidedAt: null, voidReason: null,
    })
    const fondo = {
      id: "f", userId: "u", accountId: "w", party: "Ana", purpose: "Viaje", currency: "USD" as const, createdAt: AHORA,
      entries: [registro("received", "receipt"), registro("returned", "statement")],
    }
    return [accountCustody(billetera, [], [fondo]).ownCash.toMajor(), accountCash(billetera, []).overdraftUsed.toMajor()]
  }
  assert.deepEqual(cifras(), [0, 0])
})

test("Dado un abono de un tercero anotado con otra glosa, cuando la cartola lo trae, entonces lo ofrece como el mismo y no lo agrega solo", () => {
  const filas = () => proponer([receipt], [fila({ description: "Traspaso De:Ana P D Lopez" })])
  assert.deepEqual(filas().reconcileInput.additions, [])
  assert.deepEqual(filas().ambiguous.map((a) => a.candidates.map((c) => c.id)), [["ajeno"]])
})
