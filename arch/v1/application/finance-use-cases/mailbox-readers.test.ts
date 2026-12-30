import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { Money } from "../../domain/finance/money.ts"
import type { EmailEvent } from "./bank-email-map.ts"
import {
  readerOutcome,
  readWithModes,
  type Readings,
  type ReaderResult,
} from "./mailbox-readers.ts"

const omitido: ReaderResult = { kind: "skip" }
const conflicto: ReaderResult = { kind: "review", reason: "conflict" }
const discrepancia = (issue: string): ReaderResult => ({
  kind: "review",
  reason: "conflict",
  issues: [issue],
})
const noDisponible: ReaderResult = { kind: "review", reason: "unavailable" }
const incompleto: ReaderResult = { kind: "review", reason: "incomplete" }

function evento(cambios: Partial<EmailEvent> = {}): ReaderResult {
  return {
    kind: "event",
    event: {
      kind: "expense",
      source: "cargo_cuenta",
      amount: Money.fromMinor(12_997, "CLP"),
      date: new Date("2026-12-30T00:00:00Z"),
      receivedAt: new Date("2026-12-30T15:00:00Z"),
      description: "Compra sintética",
      instrument: { kind: "checking", ref: "12345678" },
      paymentTarget: null,
      cashLeg: null,
      tefId: null,
      externalId: "email:txn:reglas-303",
      ...cambios,
    },
  }
}

type Transferencia = Extract<ReaderResult, { kind: "transfer" }>["transfer"]

function transferencia(cambios: Partial<Transferencia> = {}): ReaderResult {
  return {
    kind: "transfer",
    transfer: {
      bank: "bancochile",
      ref: "12345678",
      amount: Money.fromMinor(12_997, "CLP"),
      date: new Date("2026-12-30T00:00:00Z"),
      state: "credit",
      ...cambios,
    },
  }
}

type Decision = {
  resultado: ReaderResult
  lectores: string[]
}

function restriccionesLectura(
  decision: Decision,
  resultado: ReaderResult,
  lectores: string[]
): string[] {
  const errores: string[] = []
  if (!isDeepStrictEqual(resultado, decision.resultado))
    errores.push("El aviso no conserva la decisión de lectura acordada")
  if (!isDeepStrictEqual(lectores, decision.lectores))
    errores.push("Se consultó un lector fuera del modo o del orden elegido")
  return errores
}

const decisiones = {
  rules: { resultado: evento(), lectores: ["reglas"] },
  luna: { resultado: transferencia(), lectores: ["luna"] },
  both: { resultado: evento(), lectores: ["reglas", "luna"] },
} satisfies Record<string, Decision>

test("Modelo · cada modo respeta sus lectores y la decisión financiera acordada", () => {
  const valida = restriccionesLectura(decisiones.both, evento(), [
    "reglas",
    "luna",
  ])
  if (!isDeepStrictEqual(valida, [])) throw new Error(JSON.stringify(valida))
  const invalida = restriccionesLectura(decisiones.rules, conflicto, [
    "reglas",
    "luna",
  ])
  if (
    !isDeepStrictEqual(invalida, [
      "El aviso no conserva la decisión de lectura acordada",
      "Se consultó un lector fuera del modo o del orden elegido",
    ])
  )
    throw new Error(JSON.stringify(invalida))
})

test("Dado el modo reglas, cuando llega un aviso, entonces se conserva su lectura sin consultar a Luna", async () => {
  const lectores: string[] = []
  const resultado = await readWithModes(
    "rules",
    () => {
      lectores.push("reglas")
      return evento()
    },
    async () => {
      lectores.push("luna")
      throw new Error("Luna no debe consultarse")
    }
  )
  assert.deepEqual(
    restriccionesLectura(decisiones.rules, resultado, lectores),
    []
  )
})

test("Dado el modo Luna, cuando llega un aviso, entonces se conserva su lectura sin consultar las reglas", async () => {
  const lectores: string[] = []
  const resultado = await readWithModes(
    "luna",
    () => {
      lectores.push("reglas")
      throw new Error("Las reglas no deben consultarse")
    },
    async () => {
      lectores.push("luna")
      return transferencia()
    }
  )
  assert.deepEqual(
    restriccionesLectura(decisiones.luna, resultado, lectores),
    []
  )
})

test("Dado el modo ambos, cuando las reglas ya entienden un aviso, entonces Luna también lo lee después y sin recibir esa interpretación", async () => {
  const lectores: string[] = []
  let argumentosLuna: unknown[] = []
  const resultado = await readWithModes(
    "both",
    () => {
      lectores.push("reglas")
      return evento()
    },
    async (...argumentos: unknown[]) => {
      argumentosLuna = argumentos
      lectores.push("luna")
      return evento()
    }
  )
  assert.deepEqual(
    restriccionesLectura(decisiones.both, resultado, lectores),
    []
  )
  assert.deepEqual(argumentosLuna, [])
})

test("Dado un movimiento en que ambos lectores coinciden, cuando cambian solo la descripción o la identidad del correo, entonces se conserva el evento de reglas", async () => {
  const reglas = evento()
  const resultado = await readWithModes(
    "both",
    () => reglas,
    async () =>
      evento({
        description: "Otra descripción del mismo gasto",
        externalId: "email:mid:luna-303",
      })
  )
  assert.deepEqual(
    restriccionesLectura({ resultado: reglas, lectores: [] }, resultado, []),
    []
  )
})

test("Dado un solo lector con un resultado válido, cuando el otro omite o entrega una lectura incompleta o no disponible, entonces se aprovecha el resultado válido", async () => {
  for (const valido of [evento(), transferencia()]) {
    for (const sinResultado of [omitido, incompleto, noDisponible]) {
      for (const [reglas, luna] of [
        [valido, sinResultado],
        [sinResultado, valido],
      ]) {
        const resultado = await readWithModes(
          "both",
          () => reglas,
          async () => luna
        )
        assert.deepEqual(
          restriccionesLectura(
            { resultado: valido, lectores: [] },
            resultado,
            []
          ),
          []
        )
      }
    }
  }
})

test("Dado un aviso entendido por reglas, cuando Luna falla al responder, entonces se conserva la lectura de reglas", async () => {
  for (const valido of [evento(), transferencia()]) {
    const resultado = await readWithModes(
      "both",
      () => valido,
      async () => {
        throw new Error("Proveedor temporalmente sin respuesta")
      }
    )
    assert.deepEqual(
      restriccionesLectura({ resultado: valido, lectores: [] }, resultado, []),
      []
    )
  }
})

test("Dado un aviso sin resultado válido, cuando un lector queda no disponible o Luna falla, entonces el aviso queda pendiente por indisponibilidad", async () => {
  for (const [reglas, luna] of [
    [omitido, noDisponible],
    [noDisponible, omitido],
    [noDisponible, noDisponible],
  ]) {
    assert.deepEqual(
      restriccionesLectura(
        { resultado: noDisponible, lectores: [] },
        await readWithModes(
          "both",
          () => reglas,
          async () => luna
        ),
        []
      ),
      []
    )
  }
  assert.deepEqual(
    restriccionesLectura(
      { resultado: noDisponible, lectores: [] },
      await readWithModes(
        "both",
        () => omitido,
        async () => {
          throw new Error("Proveedor temporalmente sin respuesta")
        }
      ),
      []
    ),
    []
  )
})

test("Dado un aviso que ninguno entiende, cuando ambos lectores lo omiten, entonces queda omitido", async () => {
  assert.deepEqual(
    restriccionesLectura(
      { resultado: omitido, lectores: [] },
      await readWithModes(
        "both",
        () => omitido,
        async () => omitido
      ),
      []
    ),
    []
  )
})

test("Dado dos lecturas que discrepan sobre la operación, cuando una dice gasto y otra ajuste o transferencia, entonces el aviso queda en revisión por conflicto", async () => {
  for (const distinta of [
    evento({
      kind: "internal_payment",
      source: "pago_tarjeta",
      paymentTarget: "credit_national",
    }),
    evento({ source: "transferencia" }),
    transferencia(),
  ]) {
    for (const [reglas, luna] of [
      [evento(), distinta],
      [distinta, evento()],
    ]) {
      assert.deepEqual(
        restriccionesLectura(
          { resultado: discrepancia("reader_kind"), lectores: [] },
          await readWithModes(
            "both",
            () => reglas,
            async () => luna
          ),
          []
        ),
        []
      )
    }
  }
  assert.deepEqual(
    await readWithModes(
      "both",
      () =>
        evento({
          kind: "internal_payment",
          source: "pago_tarjeta",
          paymentTarget: "credit_national",
        }),
      async () =>
        evento({
          kind: "internal_payment",
          source: "pago_tarjeta",
          paymentTarget: "credit_international",
        })
    ),
    discrepancia("reader_kind")
  )
})

test("Dado dos lecturas de un gasto, cuando difieren en cuenta, fecha, monto, moneda o pata de caja, entonces hay conflicto incluso por un peso o al cambiar el día", async () => {
  const diferencias: Partial<EmailEvent>[] = [
    { instrument: { kind: "checking", ref: "12345679" } },
    { instrument: { kind: "credit_card", last4: "5678" } },
    { instrument: null },
    { date: new Date("2026-12-29T00:00:00Z") },
    { date: new Date("2026-12-31T00:00:00Z") },
    { amount: Money.fromMinor(12_996, "CLP") },
    { amount: Money.fromMinor(12_998, "CLP") },
    { amount: Money.fromMinor(12_997, "USD") },
    { cashLeg: { ref: "12345678", amount: Money.fromMinor(12_997, "CLP") } },
  ]
  for (const diferencia of diferencias) {
    assert.deepEqual(
      restriccionesLectura(
        {
          resultado: discrepancia(
            "amount" in diferencia
              ? "reader_amount"
              : "date" in diferencia
                ? "reader_date"
                : "reader_account"
          ),
          lectores: [],
        },
        await readWithModes(
          "both",
          () => evento(),
          async () => evento(diferencia)
        ),
        []
      ),
      []
    )
  }
  const pataCaja = { ref: "12345678", amount: Money.fromMinor(12_997, "CLP") }
  for (const distinta of [
    { ...pataCaja, ref: "12345679" },
    { ...pataCaja, amount: Money.fromMinor(12_996, "CLP") },
    { ...pataCaja, amount: Money.fromMinor(12_998, "CLP") },
    { ...pataCaja, amount: Money.fromMinor(12_997, "USD") },
  ]) {
    assert.deepEqual(
      restriccionesLectura(
        {
          resultado: discrepancia(
            distinta.ref === pataCaja.ref ? "reader_amount" : "reader_account"
          ),
          lectores: [],
        },
        await readWithModes(
          "both",
          () => evento({ cashLeg: pataCaja }),
          async () => evento({ cashLeg: distinta })
        ),
        []
      ),
      []
    )
  }
  let semilla = 303
  for (let muestra = 0; muestra < 100; muestra++) {
    semilla = (Math.imul(semilla, 1_664_525) + 1_013_904_223) >>> 0
    const pesos = 2 + (semilla % 10_000_000)
    for (const diferencia of [-1, 0, 1]) {
      const reglas = evento({ amount: Money.fromMinor(pesos, "CLP") })
      const luna = evento({
        amount: Money.fromMinor(pesos + diferencia, "CLP"),
      })
      const esperado: ReaderResult =
        diferencia === 0 ? reglas : discrepancia("reader_amount")
      assert.deepEqual(
        restriccionesLectura(
          { resultado: esperado, lectores: [] },
          await readWithModes(
            "both",
            () => reglas,
            async () => luna
          ),
          []
        ),
        []
      )
    }
  }
})

test("Dado dos lecturas de una transferencia, cuando difieren en estado, banco, cuenta, fecha, monto o moneda, entonces se pide revisión y una orden nunca se convierte en abono", async () => {
  const diferencias: Partial<Transferencia>[] = [
    { state: "order" },
    { bank: "bice" },
    { ref: "12345679" },
    { date: new Date("2026-12-29T00:00:00Z") },
    { date: new Date("2026-12-31T00:00:00Z") },
    { amount: Money.fromMinor(12_996, "CLP") },
    { amount: Money.fromMinor(12_998, "CLP") },
    { amount: Money.fromMinor(12_997, "USD") },
  ]
  for (const diferencia of diferencias) {
    for (const [reglas, luna] of [
      [transferencia(), transferencia(diferencia)],
      [transferencia(diferencia), transferencia()],
    ]) {
      assert.deepEqual(
        restriccionesLectura(
          {
            resultado: discrepancia(
              "amount" in diferencia
                ? "reader_amount"
                : "date" in diferencia
                  ? "reader_date"
                  : "state" in diferencia
                    ? "reader_kind"
                    : "reader_account"
            ),
            lectores: [],
          },
          await readWithModes(
            "both",
            () => reglas,
            async () => luna
          ),
          []
        ),
        []
      )
    }
  }
})

test("Dado dos lecturas coincidentes de una transferencia, cuando ambas reconocen orden o ambas abono, entonces se conserva el resultado de reglas con ese mismo estado", async () => {
  for (const state of ["order", "credit"] as const) {
    const reglas = transferencia({ state })
    const resultado = await readWithModes(
      "both",
      () => reglas,
      async () => transferencia({ state })
    )
    assert.deepEqual(
      restriccionesLectura({ resultado: reglas, lectores: [] }, resultado, []),
      []
    )
  }
})

test("Dado un evento reconocido por reglas, cuando Luna declara explícitamente un conflicto, entonces ese evento queda en revisión", async () => {
  for (const valido of [evento(), transferencia()]) {
    assert.deepEqual(
      restriccionesLectura(
        { resultado: conflicto, lectores: [] },
        await readWithModes(
          "both",
          () => valido,
          async () => conflicto
        ),
        []
      ),
      []
    )
  }
})

test("Si Luna tampoco entiende el comprobante se conservan los datos pendientes detectados por las reglas", async () => {
  const pending: ReaderResult = {
    kind: "review",
    reason: "incomplete",
    issues: ["bank", "amount"],
  }
  for (const purpose of ["ingest", "retry"] as const) {
    assert.deepEqual(
      restriccionesLectura(
        { resultado: pending, lectores: [] },
        await readWithModes(
          "both",
          () => pending,
          async () => incompleto,
          purpose
        ),
        []
      ),
      []
    )
  }
})

test("Si los lectores difieren en el cargo de un pago de tarjeta se identifica la cuenta o el monto", async () => {
  const payment = (ref: string, clp: number) =>
    evento({
      kind: "internal_payment",
      source: "pago_tarjeta",
      paymentTarget: "credit_international",
      instrument: { kind: "credit_card", last4: "1234" },
      amount: Money.fromMinor(1000, "USD"),
      cashLeg: { ref, amount: Money.fromMinor(clp, "CLP") },
    })
  for (const [issue, other] of [
    ["reader_amount", payment("12345678", 9800)],
    ["reader_account", payment("87654321", 9500)],
  ] as const) {
    assert.deepEqual(
      restriccionesLectura(
        {
          resultado: { kind: "review", reason: "conflict", issues: [issue] },
          lectores: [],
        },
        await readWithModes(
          "both",
          () => payment("12345678", 9500),
          async () => other,
          "retry"
        ),
        []
      ),
      []
    )
  }
})

test("Si Luna detecta un conflicto y las reglas dudan del monto se explican los dos motivos", async () => {
  const pending: ReaderResult = {
    kind: "review",
    reason: "incomplete",
    issues: ["amount"],
  }
  assert.deepEqual(
    restriccionesLectura(
      {
        resultado: {
          kind: "review",
          reason: "conflict",
          issues: ["amount", "reader_conflict"],
        },
        lectores: [],
      },
      await readWithModes(
        "both",
        () => pending,
        async () => conflicto,
        "retry"
      ),
      []
    ),
    []
  )
})

type Conteo = { mode: string; origin: string; review: boolean; cause: string }

function restriccionesConteo(esperado: Conteo, conteos: Conteo[]) {
  const errores: string[] = []
  if (conteos.length !== 1) errores.push("Cada lectura se cuenta una sola vez")
  if (!isDeepStrictEqual(conteos[0], esperado))
    errores.push("El conteo no indica quién reconoció el aviso ni la causa")
  return errores
}

test("Modelo · una lectura suma una vez con su origen y su causa", () => {
  const esperado = { mode: "both", origin: "both", review: false, cause: "ok" }
  if (!isDeepStrictEqual(restriccionesConteo(esperado, [esperado]), []))
    throw new Error("Una coincidencia suma una vez a ambos lectores")
  if (
    !isDeepStrictEqual(
      restriccionesConteo(esperado, [{ ...esperado, origin: "luna" }, esperado]),
      [
        "Cada lectura se cuenta una sola vez",
        "El conteo no indica quién reconoció el aviso ni la causa",
      ]
    )
  )
    throw new Error("El modelo debe detectar un conteo doble o mal atribuido")
})

async function contarLectura(
  mode: "rules" | "luna" | "both",
  reglas: ReaderResult,
  luna: ReaderResult
) {
  const lecturas: Readings[] = []
  const resultado = await readWithModes(
    mode,
    () => reglas,
    async () => luna,
    "ingest",
    (lectura) => lecturas.push(lectura)
  )
  const conteos: Conteo[] = lecturas.map((l) => readerOutcome(mode, l, resultado))
  return conteos
}

test("Dado un aviso leído por reglas, Luna o ambos, cuando termina la lectura, entonces se cuenta quién lo reconoció y en qué difieren sin incluir datos del aviso", async () => {
  const otroMonto = evento({ amount: Money.fromMinor(99_999, "CLP") })
  const otroMontoYFecha = evento({
    amount: Money.fromMinor(99_999, "CLP"),
    date: new Date("2026-12-29T00:00:00Z"),
  })
  for (const [mode, reglas, luna, origin, review, cause] of [
    ["rules", evento(), omitido, "rules", false, "ok"],
    ["rules", incompleto, omitido, "none", true, "incomplete"],
    ["luna", omitido, transferencia(), "luna", false, "ok"],
    ["luna", omitido, noDisponible, "none", true, "unavailable"],
    ["both", evento(), evento(), "both", false, "ok"],
    ["both", evento(), otroMonto, "both", true, "reader_amount"],
    ["both", evento(), otroMontoYFecha, "both", true, "reader_amount+reader_date"],
    ["both", evento(), transferencia(), "both", true, "reader_kind"],
    ["both", evento(), noDisponible, "rules", false, "unavailable"],
    ["both", evento(), omitido, "rules", false, "not_recognized"],
    ["both", incompleto, evento(), "luna", false, "incomplete"],
    ["both", evento(), conflicto, "rules", true, "conflict"],
    ["both", omitido, omitido, "none", false, "not_recognized"],
    ["both", discrepancia("COMERCIO 12345678"), omitido, "none", true, "other"],
  ] as const) {
    const esperado = { mode, origin, review, cause }
    const conteos = await contarLectura(mode, reglas, luna)
    assert.deepEqual(
      restriccionesConteo(esperado, conteos),
      [],
      `${mode}: ${origin} ${cause} ${JSON.stringify(conteos)}`
    )
  }
})
