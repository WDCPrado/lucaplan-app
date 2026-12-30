import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { Money } from "./money.ts"
import {
  custodyPosition,
  fundTotals,
  withdrawalRejection,
  unreflectedDeposits,
  voidRejection,
  type ThirdPartyEntry,
  type ThirdPartyFund,
} from "./third-party-fund.domain.ts"

type Registro = { tipo: "abono" | "devolucion"; monto: number; quitado: boolean }

function restriccionesFondo(
  registros: Registro[],
  salida: { recibido: number; devuelto: number; pendiente: number; estado: string }
) {
  const errores: string[] = []
  const vigentes = registros.filter((r) => !r.quitado)
  let recibido = 0
  let devuelto = 0
  for (const r of vigentes) {
    if (r.tipo === "abono") recibido += r.monto
    else devuelto += r.monto
  }
  if (salida.recibido !== recibido) errores.push("Lo recibido no suma los abonos vigentes")
  if (salida.devuelto !== devuelto) errores.push("Lo devuelto no suma las devoluciones vigentes")
  if (salida.pendiente + salida.devuelto !== salida.recibido) errores.push("Lo pendiente más lo devuelto debe ser lo recibido")
  if (salida.pendiente < 0) errores.push("Se debe menos que cero")
  const estado =
    vigentes.length === 0 ? "voided"
      : devuelto === 0 ? "pending"
        : devuelto < recibido ? "partial" : "returned"
  if (salida.estado !== estado) errores.push(`El estado debía ser ${estado}`)
  return errores
}

test("Modelo · un fondo debe lo recibido menos lo devuelto y nunca menos que cero", () => {
  const registros: Registro[] = [
    { tipo: "abono", monto: 100, quitado: false },
    { tipo: "abono", monto: 50, quitado: true },
    { tipo: "devolucion", monto: 30, quitado: false },
  ]
  if (!isDeepStrictEqual(restriccionesFondo(registros, { recibido: 100, devuelto: 30, pendiente: 70, estado: "partial" }), []))
    throw new Error("Fondo válido rechazado")
  if (!isDeepStrictEqual(
    restriccionesFondo(registros, { recibido: 150, devuelto: 30, pendiente: 120, estado: "partial" }),
    ["Lo recibido no suma los abonos vigentes"]
  )) throw new Error("Contó un abono quitado")
  if (!isDeepStrictEqual(
    restriccionesFondo(registros, { recibido: 100, devuelto: 30, pendiente: 70, estado: "returned" }),
    ["El estado debía ser partial"]
  )) throw new Error("Estado equivocado aceptado")
})

function restriccionesCaja(
  entrada: { banco: number; sinReflejar: number; custodia: number },
  salida: { propia: number; faltante: number }
) {
  const errores: string[] = []
  if (salida.propia + entrada.custodia !== entrada.banco + entrada.sinReflejar)
    errores.push("La caja propia y la plata ajena deben sumar lo que hay en la cuenta")
  if (salida.faltante < 0 || salida.propia + salida.faltante < 0) errores.push("El faltante no cubre la custodia")
  if (salida.faltante > 0 && salida.propia + salida.faltante !== 0) errores.push("El faltante debe ser lo justo")
  return errores
}

test("Modelo · la caja propia y la plata ajena suman el saldo, y el faltante es lo justo", () => {
  const entrada = { banco: 4_700_000, sinReflejar: 0, custodia: 5_000_000 }
  if (!isDeepStrictEqual(restriccionesCaja(entrada, { propia: -300_000, faltante: 300_000 }), []))
    throw new Error("El ejemplo de Willy fue rechazado")
  if (!isDeepStrictEqual(restriccionesCaja(entrada, { propia: 0, faltante: 0 }), [
    "La caja propia y la plata ajena deben sumar lo que hay en la cuenta",
  ])) throw new Error("Aceptó esconder la caja negativa")
  if (!isDeepStrictEqual(restriccionesCaja(entrada, { propia: -300_000, faltante: 400_000 }), ["El faltante debe ser lo justo"]))
    throw new Error("Aceptó un faltante exagerado")
})

const azar = (semilla: number) => () => (semilla = (semilla * 48271) % 2147483647)

const registro = (id: string, r: Registro, over: Partial<ThirdPartyEntry> = {}): ThirdPartyEntry => ({
  id,
  fundId: "f",
  transactionId: `t-${id}`,
  kind: r.tipo === "abono" ? "received" : "returned",
  amount: Money.of(r.monto, "CLP"),
  date: "2026-12-10",
  description: "Transferencia",
  evidence: "comprobante",
  channel: "app",
  origin: "statement",
  createdAt: new Date("2026-12-10T12:00:00Z"),
  voidedAt: r.quitado ? new Date("2026-12-11T12:00:00Z") : null,
  voidReason: r.quitado ? "error" : null,
  ...over,
})
const fondo = (registros: Registro[]): ThirdPartyFund => ({
  id: "f",
  userId: "u1",
  accountId: "a1",
  party: "Ana",
  purpose: "Viaje",
  currency: "CLP",
  createdAt: new Date("2026-12-01T12:00:00Z"),
  entries: registros.map((r, i) => registro(`e${i}`, r)),
})
const totales = (registros: Registro[]) => {
  const t = fundTotals(fondo(registros))
  return {
    recibido: t.received.toMajor(),
    devuelto: t.returned.toMajor(),
    pendiente: t.outstanding.toMajor(),
    estado: t.status,
  }
}

test("Dado un abono de 100.000, cuando se devuelve de a partes, entonces el fondo pasa de pendiente a parcial, a devuelto y, si se quita todo, a anulado", () => {
  const abono: Registro = { tipo: "abono", monto: 100_000, quitado: false }
  const devolucion = (monto: number): Registro => ({ tipo: "devolucion", monto, quitado: false })
  const pasos: [Registro[], number, string][] = [
    [[abono], 100_000, "pending"],
    [[abono, devolucion(1)], 99_999, "partial"],
    [[abono, devolucion(99_999)], 1, "partial"],
    [[abono, devolucion(99_999), devolucion(1)], 0, "returned"],
    [[{ ...abono, quitado: true }], 0, "voided"],
    [[], 0, "voided"],
  ]
  for (const [registros, pendiente, estado] of pasos) {
    const salida = totales(registros)
    assert.deepEqual(restriccionesFondo(registros, salida), [], JSON.stringify(registros))
    assert.equal(salida.pendiente, pendiente)
    assert.equal(salida.estado, estado)
  }
})

test("Dadas cientos de historias al azar, cuando solo se acepta lo que el fondo permite, entonces nunca se debe menos que cero", () => {
  const next = azar(296)
  let devolucionesRechazadas = 0
  let quitadosRechazados = 0
  for (let historia = 0; historia < 300; historia++) {
    let registros: Registro[] = []
    for (let paso = 0; paso < 12; paso++) {
      const actual = fondo(registros)
      const debe = registros.reduce((s, r) => s + (r.quitado ? 0 : r.tipo === "abono" ? r.monto : -r.monto), 0)
      const accion = next() % 3
      if (accion === 0) registros = [...registros, { tipo: "abono", monto: 1 + (next() % 9_973), quitado: false }]
      if (accion === 1) {
        const monto = Math.max(1, debe + (next() % 3) - 1 - (next() % 2) * (next() % 500))
        const rechazo = withdrawalRejection(actual, Money.of(monto, "CLP"))
        assert.equal(rechazo !== null, monto > debe, `devolver ${monto} con ${debe} pendientes`)
        if (rechazo) devolucionesRechazadas++
        else registros = [...registros, { tipo: "devolucion", monto, quitado: false }]
      }
      const vigentes = registros.flatMap((r, i) => (r.quitado ? [] : [i]))
      if (accion === 2 && vigentes.length) {
        const i = vigentes[next() % vigentes.length]
        const rechazo = voidRejection(actual, actual.entries[i])
        assert.equal(rechazo !== null, registros[i].tipo === "abono" && debe < registros[i].monto)
        if (rechazo) quitadosRechazados++
        else registros = registros.map((r, j) => (j === i ? { ...r, quitado: true } : r))
      }
      assert.deepEqual(restriccionesFondo(registros, totales(registros)), [], JSON.stringify(registros))
    }
  }
  assert.ok(devolucionesRechazadas > 50 && quitadosRechazados > 50, "la semilla debe pasar por los dos rechazos")
})

const cajaDe = (caso: { banco: number; sinReflejar: number; custodia: number }) => {
  const p = custodyPosition({
    bankBalance: Money.of(caso.banco, "CLP"),
    unreflected: Money.of(caso.sinReflejar, "CLP"),
    reserved: Money.of(caso.custodia, "CLP"),
  })
  return { propia: p.ownCash.toMajor(), faltante: p.shortfall.toMajor() }
}

test("Dado cualquier saldo, cuando hay plata ajena, entonces la caja propia es lo que sobra y puede quedar negativa", () => {
  const next = azar(4_700)
  const casos = [
    { banco: 5_000_000, sinReflejar: 0, custodia: 5_000_000 },
    { banco: 4_999_999, sinReflejar: 0, custodia: 5_000_000 },
    { banco: 0, sinReflejar: 0, custodia: 0 },
    ...Array.from({ length: 300 }, () => ({ banco: next() % 9_999, sinReflejar: next() % 3_333, custodia: next() % 12_345 })),
  ]
  for (const caso of casos) {
    const salida = cajaDe(caso)
    assert.deepEqual(restriccionesCaja(caso, salida), [], JSON.stringify(caso))
  }
})

test("Dado un abono anotado con comprobante, cuando la cuenta está conciliada hasta el día 10, entonces solo falta reflejar el del 11 en adelante", () => {
  const abono: Registro = { tipo: "abono", monto: 7, quitado: false }
  const sinReflejar = (over: Partial<ThirdPartyEntry>, conciliado: string | null = "2026-12-10") =>
    unreflectedDeposits([{ entries: [registro("e", abono, { origin: "receipt", ...over })] }], "CLP", conciliado).toMajor()
  assert.equal(sinReflejar({ date: "2026-12-09" }), 0, "el día antes del corte")
  assert.equal(sinReflejar({ date: "2026-12-10" }), 0, "el mismo día del corte")
  assert.equal(sinReflejar({ date: "2026-12-11" }), 7, "el día después del corte")
  assert.equal(sinReflejar({ date: "2020-01-01" }, null), 7, "nunca conciliada")
  assert.equal(sinReflejar({ date: "2026-12-11", origin: "statement" }), 0, "ya confirmado por la cartola")
  assert.equal(sinReflejar({ date: "2026-12-11", origin: "email" }), 0, "avisado por correo")
  assert.equal(sinReflejar({ date: "2026-12-11", voidedAt: new Date("2026-12-12T12:00:00Z") }), 0, "quitado")
  assert.equal(sinReflejar({ date: "2026-12-11", kind: "returned" }), 0, "una devolución")
})
