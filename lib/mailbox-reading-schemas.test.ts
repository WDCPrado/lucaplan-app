import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { noticeReview, noticeCorrection } from "./mailbox-reading-schemas.ts"
import { todayKey } from "../arch/shared/today.ts"

function restriccionesCorreccion(
  valido: boolean,
  resultado: { success: boolean }
) {
  return valido === resultado.success
    ? []
    : ["La corrección permite datos inválidos o rechaza un aviso válido"]
}

test("Modelo · una corrección respeta el calendario, la moneda y el alcance de un solo aviso", () => {
  if (!isDeepStrictEqual(restriccionesCorreccion(true, { success: true }), []))
    throw new Error("El ejemplo válido se debe aceptar")
  if (
    !isDeepStrictEqual(restriccionesCorreccion(false, { success: true }), [
      "La corrección permite datos inválidos o rechaza un aviso válido",
    ])
  )
    throw new Error("Una entrada fuera del contrato no puede cambiar el aviso")
})

const base = {
  accountId: "cuenta-demo",
  currency: "CLP",
  date: todayKey(),
  amount: 14891,
}

test("Solo se corrigen importes positivos en pesos enteros o dólares con hasta dos decimales", () => {
  for (const [currency, amount, valid] of [
    ["CLP", 14891, true],
    ["CLP", 0, false],
    ["CLP", -5, false],
    ["CLP", 17.5, false],
    ["USD", 1.01, true],
    ["USD", 0.01, true],
    ["USD", 1.001, false],
    ["USD", Infinity, false],
    ["CLP", 999_999_999_999, true],
    ["CLP", 1_000_000_000_000, false],
    ["EUR", 1, false],
  ] as const) {
    const result = noticeCorrection.safeParse({ ...base, currency, amount })
    assert.deepEqual(restriccionesCorreccion(valid, result), [])
  }
})

test("Al corregir el aviso no se pueden enviar saldos, una fecha futura ni una cuenta vacía", () => {
  const tomorrow = new Date(todayKey())
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  for (const changes of [
    { date: "2026-02-29" },
    { date: tomorrow.toISOString().slice(0, 10) },
    { accountId: "" },
    { accountId: "  " },
    { balance: 10000 },
    { senderBank: "Banco ficticio" },
    { amount: "12997" },
  ]) {
    assert.deepEqual(
      restriccionesCorreccion(
        false,
        noticeCorrection.safeParse({ ...base, ...changes })
      ),
      []
    )
  }
})

test("La revisión solo admite la versión conocida y nunca permite elegir otra persona ni adjuntar un correo", () => {
  const query = {
    action: "retry",
    mailboxId: "buzón",
    noticeId: "aviso",
    revision: 0,
    permissionVersion: "f".repeat(64),
  }
  for (const invalid of [
    { userId: "otra" },
    { html: "<p>Otro correo</p>" },
    { amount: 23 },
    { revision: -1 },
    { permissionVersion: "" },
    { action: "correct" },
  ]) {
    assert.deepEqual(
      restriccionesCorreccion(
        false,
        noticeReview.safeParse({ ...query, ...invalid })
      ),
      []
    )
  }
  for (const values of [
    query,
    { ...query, action: "inspect" },
    { ...query, action: "correct", ...base },
  ])
    assert.deepEqual(
      restriccionesCorreccion(true, noticeReview.safeParse(values)),
      []
    )
})
