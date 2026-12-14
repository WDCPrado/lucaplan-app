import assert from "node:assert/strict"
import { test } from "node:test"
import type { Transaction } from "./finance.domain.ts"
import { pickLoanItemFor, type InstallmentPlan } from "./installment.domain.ts"
import { Money } from "./money.ts"
import {
  matchesTemplate,
  paymentCandidateRejection,
  type RecurringTemplate,
} from "./recurring.domain.ts"

const clp = (amount: number) => Money.of(amount, "CLP")
const date = new Date("2030-04-15")
const common = {
  userId: "usuario",
  accountId: "cuenta",
  categoryId: "categoria",
  currency: "CLP",
  dayOfMonth: 15,
  startDate: date,
} as const

const plan: InstallmentPlan = {
  ...common,
  id: "prestamo",
  kind: "loan",
  description: "Préstamo de prueba",
  sourceTransactionId: null,
  totalAmount: clp(20_000),
  installmentsCount: 2,
  tolerancePct: 10,
  completedAt: null,
  items: [date, new Date("2030-05-15")].map((dueDate, i) => ({
    id: `cuota-${i + 1}`,
    index: i + 1,
    amount: clp(10_000),
    dueDate,
    transactionId: null,
    paidOutsideApp: false,
  })),
}

for (const installmentNumber of [null, 1]) {
  const aviso =
    installmentNumber === null
      ? "sin número de cuota"
      : "que identifica la cuota 1"
  const elegir = (amount: number) =>
    pickLoanItemFor(
      {
        accountId: plan.accountId,
        date,
        amount: clp(amount),
        installmentNumber,
      },
      [plan]
    )

  test(`el préstamo activo acepta un pago ${aviso} en los límites del 10 %`, () => {
    for (const amount of [9_000, 11_000]) {
      assert.equal(elegir(amount)?.item?.id, "cuota-1")
    }
  })

  test(`el préstamo activo rechaza un pago ${aviso} fuera del 10 %`, () => {
    for (const amount of [8_999, 11_001]) {
      assert.equal(elegir(amount), null)
    }
  })
}

const seguro: RecurringTemplate = {
  ...common,
  id: "seguro",
  label: "Póliza de prueba",
  description: "Seguro 360",
  direction: "debit",
  baseAmount: clp(10_000),
  tolerancePct: 5,
  periodicity: "monthly",
  endDate: null,
  isActive: true,
  url: null,
}

function cargo(description: string, amount: number): Transaction {
  return {
    id: "cargo",
    userId: seguro.userId,
    accountId: seguro.accountId,
    categoryId: null,
    date,
    description,
    amount: clp(amount),
    direction: "debit",
    status: "confirmed",
    isInternal: false,
    externalId: "aviso",
    origin: "email",
  }
}

for (const modo of ["automático", "elegido a mano"]) {
  function comprobar(tx: Transaction, rechazo: RegExp | null) {
    if (modo === "automático") {
      assert.equal(matchesTemplate(tx, seguro), rechazo === null)
      return
    }
    const motivo = paymentCandidateRejection(tx, seguro, "2030-04")
    if (rechazo) assert.match(motivo ?? "", rechazo)
    else assert.equal(motivo, null)
  }

  test(`Seguro 360 acepta «Cargo Seguro 360» en los límites del 5 % (cobro ${modo})`, () => {
    for (const amount of [9_500, 10_500])
      comprobar(cargo("Cargo Seguro 360", amount), null)
  })

  test(`Seguro 360 rechaza «Cargo Seguro 360» por monto fuera del 5 % (cobro ${modo})`, () => {
    for (const amount of [9_499, 10_501])
      comprobar(cargo("Cargo Seguro 360", amount), /monto/i)
  })

  test(`Seguro 360 rechaza «Seguro 720» aunque coincida el monto (cobro ${modo})`, () => {
    comprobar(cargo("Seguro 720", 10_000), /texto/i)
  })

  test(`Seguro 360 rechaza otro comercio con el mismo número y monto (cobro ${modo})`, () => {
    comprobar(cargo("Librería 360", 10_000), /texto/i)
  })
}

test("un aviso numerado del día anterior al vencimiento salda la primera cuota", () => {
  const picked = pickLoanItemFor(
    {
      accountId: plan.accountId,
      date: new Date("2030-04-14"),
      amount: clp(10_000),
      installmentNumber: 1,
    },
    [plan]
  )
  assert.equal(picked?.item.id, "cuota-1")
})
