// Fórmulas de la actualización de saldos. Corre con:
//   node --test arch/v1/domain/finance/account-balance.test.ts
// Los casos con números reales salen de dos pantallas de la app de Banco de Chile.
import { test } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { Money, type CurrencyCode } from "./money.ts"
import {
  EMPTY_BUCKET,
  AccountBalanceError,
  resolveBucket,
  resolveChecking,
  type BalanceReading,
  type BucketReading,
  type ResolvedBucket,
} from "./account-balance.domain.ts"

const reading = (over: Partial<BalanceReading> = {}): BalanceReading => ({
  last4: null,
  cash: null,
  overdraft: EMPTY_BUCKET,
  national: EMPTY_BUCKET,
  international: EMPTY_BUCKET,
  ...over,
})

// Cada escenario identifica el dato confiable del banco. En pesos enteros,
// el disponible y el utilizado deben completar exactamente el cupo.
function formulaCupoCLP(
  cupo: number | null,
  monto: number | null,
  dato: "disponible" | "usado" = "disponible"
) {
  if (cupo === null || monto === null) return null
  const complemento = cupo - monto
  return {
    cupo,
    disponible: dato === "disponible" ? monto : complemento,
    usado: dato === "usado" ? monto : complemento,
  }
}

test("Fórmula · el disponible y el usado suman el cupo conocido en CLP", () => {
  const porDisponible = formulaCupoCLP(800, 650)
  if (!isDeepStrictEqual(porDisponible, { cupo: 800, disponible: 650, usado: 150 }))
    throw new Error(`800 − 650 debía dar 150 CLP usados, dio ${JSON.stringify(porDisponible)}`)
  const porUsado = formulaCupoCLP(800, 800, "usado")
  if (!isDeepStrictEqual(porUsado, { cupo: 800, disponible: 0, usado: 800 }))
    throw new Error(`800 − 800 debía dejar 0 CLP, dio ${JSON.stringify(porUsado)}`)
  const incompleto = formulaCupoCLP(null, 650)
  if (incompleto !== null)
    throw new Error(`Sin cupo, 650 CLP no bastan, dio ${JSON.stringify(incompleto)}`)
})

function cupoEnPesos(cupo: ResolvedBucket | null) {
  return cupo && {
    cupo: cupo.limitAmount.toMajor(),
    disponible: cupo.available.toMajor(),
    usado: cupo.used.toMajor(),
  }
}

// El banco ya autorizó el cupo. La lectura puede omitir un dato, pero cero es un dato.
type Lectura = {
  moneda: CurrencyCode
  cupo: number
  disponible: number | null
  usado: number | null
}

function restriccionesCupo(
  entrada: Lectura,
  salida: { moneda: CurrencyCode; cupo: number; disponible: number; usado: number } | null
) {
  if (entrada.disponible === null && entrada.usado === null)
    return salida === null ? [] : ["Se inventó un saldo sin lectura"]
  if (!salida) return ["Se ignoró una lectura suficiente"]
  const errores: string[] = []
  if (salida.moneda !== entrada.moneda || salida.cupo !== entrada.cupo)
    errores.push("Cambió el cupo autorizado o su moneda")
  if (salida.usado + salida.disponible !== entrada.cupo)
    errores.push("El uso y el disponible no completan el cupo")
  if (entrada.disponible !== null ? salida.disponible !== entrada.disponible : salida.usado !== entrada.usado)
    errores.push("Se perdió el dato prioritario del banco")
  return errores
}

test("Modelo · el disponible manda incluso si es cero y el usado informado discrepa", () => {
  const lectura: Lectura = { moneda: "CLP", cupo: 101, disponible: 0, usado: 1 }
  const valida = restriccionesCupo(lectura, { moneda: "CLP", cupo: 101, disponible: 0, usado: 101 })
  if (!isDeepStrictEqual(valida, [])) throw new Error(valida.join(", "))
  const incorrecta = restriccionesCupo(lectura, { moneda: "CLP", cupo: 101, disponible: 100, usado: 1 })
  if (!isDeepStrictEqual(incorrecta, ["Se perdió el dato prioritario del banco"]))
    throw new Error(`Se ignoró el cero y el modelo devolvió ${JSON.stringify(incorrecta)}`)
})

function enUnidadesMinimas(saldo: ResolvedBucket | null) {
  if (!saldo) return null
  assert.equal(saldo.available.currency, saldo.limitAmount.currency)
  assert.equal(saldo.used.currency, saldo.limitAmount.currency)
  return {
    moneda: saldo.limitAmount.currency,
    cupo: Number(saldo.limitAmount.minor),
    disponible: Number(saldo.available.minor),
    usado: Number(saldo.used.minor),
  }
}

test("El cupo guardado cuadra con lecturas parciales o contradictorias en pesos y en centavos", () => {
  for (const moneda of ["CLP", "USD"] as const) {
    const mayor = (n: number | null) => n === null ? null : n / (moneda === "USD" ? 100 : 1)
    for (const cupo of [1, 101, 3_007, 25_031, 999_999]) {
      const montos = [null, 0, 1, cupo - 1, cupo]
      for (const disponible of montos) {
        for (const usado of montos) {
          const entrada = { moneda, cupo, disponible, usado }
          const lectura = { limit: mayor(cupo + 1), available: mayor(disponible), used: mayor(usado) }
          const real = enUnidadesMinimas(resolveBucket(lectura, Money.fromMinor(cupo, moneda), moneda))
          assert.deepEqual(restriccionesCupo(entrada, real), [], JSON.stringify({ entrada, real }))
        }
      }
    }
  }
})

// Caso real de la tarjeta Signature: la app del banco solo muestra el disponible.
test("solo disponible ⇒ usado = cupo guardado − disponible", () => {
  const guardado = 3_000_000
  const entrada = { limit: null, available: 1_334_697, used: null }
  const esperado = formulaCupoCLP(guardado, entrada.available)
  const real = cupoEnPesos(resolveBucket(entrada, Money.of(guardado, "CLP"), "CLP"))
  assert.deepEqual(real, esperado, "1.334.697 CLP disponibles de 3.000.000 CLP")
})

test("solo usado ⇒ disponible = cupo guardado − usado", () => {
  const guardado = 3_000_000
  const entrada = { limit: null, available: null, used: 1_665_303 }
  const esperado = formulaCupoCLP(guardado, entrada.used, "usado")
  const real = cupoEnPesos(resolveBucket(entrada, Money.of(guardado, "CLP"), "CLP"))
  assert.deepEqual(real, esperado, "1.665.303 CLP usados de 3.000.000 CLP")
})

test("disponible y usado ⇒ manda el disponible y el usado se recalcula", () => {
  const guardado = 3_000_000
  const entrada = { limit: null, available: 1_334_697, used: 1_600_000 }
  const esperado = formulaCupoCLP(guardado, entrada.available)
  const real = cupoEnPesos(resolveBucket(entrada, Money.of(guardado, "CLP"), "CLP"))
  assert.deepEqual(real, esperado, "1.334.697 disponibles y 1.600.000 usados de 3.000.000 CLP")
})

test("el cupo que trae el body NO reemplaza al guardado", () => {
  const guardado = 3_000_000
  const entrada = { limit: 3_500_000, available: 1_334_697, used: null }
  const esperado = formulaCupoCLP(guardado, entrada.available)
  const real = cupoEnPesos(resolveBucket(entrada, Money.of(guardado, "CLP"), "CLP"))
  assert.deepEqual(real, esperado, "3.500.000 CLP informados frente a 3.000.000 CLP guardados")
})

function formulaCupoInicialCLP(disponible: number, usado: number) {
  return disponible + usado
}

test("Fórmula · sin cupo previo, el disponible más el usado dan el total en CLP", () => {
  const obtenido = formulaCupoInicialCLP(650, 150)
  if (obtenido !== 800) throw new Error(`650 + 150 debía dar 800 CLP, dio ${obtenido}`)
})

test("sin cupo guardado, los montos lo estrenan", () => {
  const entrada = { limit: null, available: 955_415, used: 25_650 }
  const esperado = formulaCupoInicialCLP(entrada.available, entrada.used)
  const real = resolveBucket(entrada, null, "CLP")?.limitAmount.toMajor()
  assert.equal(real, esperado, "955.415 CLP disponibles y 25.650 CLP usados")

  const conCupo = { limit: 3_000_000, available: 1_334_697, used: null }
  const esperadoExplicito = formulaCupoCLP(conCupo.limit, conCupo.available)
  const realExplicito = cupoEnPesos(resolveBucket(conCupo, Money.zero("CLP"), "CLP"))
  assert.deepEqual(realExplicito, esperadoExplicito, "cupo guardado en cero y 3.000.000 CLP informados")
})

test("sin datos suficientes ⇒ null (el bucket no se toca)", () => {
  const guardado = 3_000_000
  const esperado = formulaCupoCLP(guardado, null)
  const real = resolveBucket(EMPTY_BUCKET, Money.of(guardado, "CLP"), "CLP")
  assert.equal(real, esperado, "cupo de 3.000.000 CLP sin disponible ni usado")

  const entrada = { limit: null, available: 1_000, used: null }
  const esperadoSinCupo = formulaCupoCLP(null, entrada.available)
  const realSinCupo = resolveBucket(entrada, null, "CLP")
  assert.equal(realSinCupo, esperadoSinCupo, "1.000 CLP disponibles sin cupo")
})

// La resta se hace en centavos enteros. Solo se formatea al final.
function formulaCupoUSD(cupoCentavos: number, disponibleCentavos: number) {
  const usado = (cupoCentavos - disponibleCentavos) / 100
  return {
    usado,
    usadoDecimal: usado.toFixed(2),
    disponibleDecimal: (disponibleCentavos / 100).toFixed(2),
  }
}

test("Fórmula · el cupo internacional conserva los centavos y los ceros finales", () => {
  const obtenido = formulaCupoUSD(1_000, 725)
  if (!isDeepStrictEqual(obtenido, { usado: 2.75, usadoDecimal: "2.75", disponibleDecimal: "7.25" }))
    throw new Error(`10,00 − 7,25 debía dar 2,75 USD, dio ${JSON.stringify(obtenido)}`)
  const entero = formulaCupoUSD(1_000, 700)
  if (entero.usadoDecimal !== "3.00")
    throw new Error(`10,00 − 7,00 debía dar 3.00 USD, dio ${entero.usadoDecimal}`)
})

function cupoEnDolares(cupo: ResolvedBucket | null) {
  return cupo && {
    usado: cupo.used.toMajor(),
    usadoDecimal: cupo.used.toDecimalString(),
    disponibleDecimal: cupo.available.toDecimalString(),
  }
}

test("USD conserva los decimales del cupo internacional", () => {
  const cupo = 250_000
  const disponible = 206_900
  const esperado = formulaCupoUSD(cupo, disponible)
  const real = cupoEnDolares(resolveBucket(
    { limit: null, available: disponible / 100, used: null },
    Money.of(cupo / 100, "USD"),
    "USD"
  ))
  assert.deepEqual(real, esperado, "2.069,00 USD disponibles de 2.500,00 USD")
})

test("en dólares los dos decimales son legítimos", () => {
  const cupo = 250_000
  const disponible = 206_955
  const esperado = formulaCupoUSD(cupo, disponible)
  const real = cupoEnDolares(resolveBucket(
    { limit: null, available: disponible / 100, used: null },
    Money.of(cupo / 100, "USD"),
    "USD"
  ))
  assert.deepEqual(real, esperado, "2.069,55 USD disponibles de 2.500,00 USD")
})

// La transcripción debe caber en el cupo y ser exacta sin redondear.
function formulaRechazo(monto: number, cupo: number, moneda: CurrencyCode) {
  const precision = moneda === "CLP" ? 0 : 2
  return monto < 0 || monto > cupo || Number(monto.toFixed(precision)) !== monto
}

test("Fórmula · se rechazan excesos de cupo o fracciones que la moneda no admite", () => {
  const justo = formulaRechazo(500, 500, "CLP")
  if (justo !== false) throw new Error(`500 de 500 CLP debía aceptarse, rechazo = ${justo}`)
  const exceso = formulaRechazo(501, 500, "CLP")
  if (exceso !== true) throw new Error(`501 de 500 CLP debía rechazarse, rechazo = ${exceso}`)
  const fraccion = formulaRechazo(1.5, 500, "CLP")
  if (fraccion !== true) throw new Error(`1,5 CLP debía rechazarse, rechazo = ${fraccion}`)
  const centavos = formulaRechazo(1.55, 500, "USD")
  if (centavos !== false) throw new Error(`1,55 USD debía aceptarse, rechazo = ${centavos}`)
  const milesimas = formulaRechazo(1.555, 500, "USD")
  if (milesimas !== true) throw new Error(`1,555 USD debía rechazarse, rechazo = ${milesimas}`)
})

function rechazaLectura(entrada: BucketReading, cupo: number, moneda: CurrencyCode) {
  try {
    resolveBucket(entrada, Money.of(cupo, moneda), moneda)
    return false
  } catch (error) {
    if (!(error instanceof AccountBalanceError)) throw error
    return true
  }
}

test("un disponible mayor que el cupo es un monto mal anotado ⇒ lanza", () => {
  const cupo = 3_000_000
  const entrada = { limit: null, available: 5_000_000, used: null }
  const esperado = formulaRechazo(entrada.available, cupo, "CLP")
  const real = rechazaLectura(entrada, cupo, "CLP")
  assert.equal(real, esperado, "5.000.000 CLP disponibles de 3.000.000 CLP")
})

test("un utilizado mayor que el cupo es un monto mal anotado ⇒ lanza", () => {
  const cupo = 3_000_000
  const entrada = { limit: null, available: null, used: 5_000_000 }
  const esperado = formulaRechazo(entrada.used, cupo, "CLP")
  const real = rechazaLectura(entrada, cupo, "CLP")
  assert.equal(real, esperado, "5.000.000 CLP usados de 3.000.000 CLP")
})

// "$1.334.697" mal leído como decimal se redondearía a $1 al construir Money.
test("un monto en pesos con decimales se rechaza como mal anotado", () => {
  const cupo = 3_000_000
  const entrada = { limit: null, available: 1.334697, used: null }
  const esperado = formulaRechazo(entrada.available, cupo, "CLP")
  const real = rechazaLectura(entrada, cupo, "CLP")
  assert.equal(real, esperado, "1,334697 CLP disponibles de 3.000.000 CLP")
})

test("más decimales de los que la moneda admite se rechazan", () => {
  const cupo = 2_500
  const entrada = { limit: null, available: 2_069.5551, used: null }
  const esperado = formulaRechazo(entrada.available, cupo, "USD")
  const real = rechazaLectura(entrada, cupo, "USD")
  assert.equal(real, esperado, "2.069,5551 USD disponibles de 2.500 USD")
})

// El saldo firmado no aporta información sobre el cupo ni el uso de la línea.
function formulaCuenta(saldo: number | null, cupo: number | null, disponible: number | null) {
  return saldo === null ? null : { saldo, linea: formulaCupoCLP(cupo, disponible) }
}

test("Fórmula · la caja conserva su signo y la deuda se calcula solo desde la línea", () => {
  const obtenido = formulaCuenta(-50, 800, 650)
  if (!isDeepStrictEqual(obtenido, { saldo: -50, linea: { cupo: 800, disponible: 650, usado: 150 } }))
    throw new Error(`Saldo −50 CLP y deuda de 150 CLP, dio ${JSON.stringify(obtenido)}`)
  const sinLinea = formulaCuenta(-50, 800, null)
  if (!isDeepStrictEqual(sinLinea, { saldo: -50, linea: null }))
    throw new Error(`−50 CLP sin datos de línea, dio ${JSON.stringify(sinLinea)}`)
  const sinSaldo = formulaCuenta(null, null, null)
  if (sinSaldo !== null) throw new Error(`Sin saldo no se actualiza, dio ${JSON.stringify(sinSaldo)}`)
})

function cuentaEnPesos(cuenta: ReturnType<typeof resolveChecking>) {
  return cuenta && { saldo: cuenta.cash.toMajor(), linea: cupoEnPesos(cuenta.overdraft) }
}

test("saldo negativo sin datos de línea conserva el saldo y no infiere deuda", () => {
  const entrada = reading({ cash: -25_650, overdraft: EMPTY_BUCKET })
  const cupo = 1_000_000
  const esperado = formulaCuenta(entrada.cash, cupo, entrada.overdraft.available)
  const real = cuentaEnPesos(resolveChecking(entrada, Money.of(cupo, "CLP")))
  assert.deepEqual(real, esperado, "−25.650 CLP sin datos de línea")
})

// Pantalla real: "DISPONIBLE -$25.650" y "Línea disponible: $955.415".
test("con la línea a la vista manda su disponible y el cupo guardado no se mueve", () => {
  const entrada = reading({
    cash: -25_650,
    overdraft: { limit: null, available: 955_415, used: null },
  })
  const cupo = 1_000_000
  const esperado = formulaCuenta(entrada.cash, cupo, entrada.overdraft.available)
  const real = cuentaEnPesos(resolveChecking(entrada, Money.of(cupo, "CLP")))
  assert.deepEqual(real, esperado, "−25.650 CLP de saldo y línea de 1.000.000 con 955.415 disponibles")
})

test("sin cupo de línea guardado, el saldo negativo no inventa un cupo", () => {
  const entrada = reading({
    cash: -25_650,
    overdraft: { limit: null, available: 955_415, used: null },
  })
  const esperado = formulaCuenta(entrada.cash, null, entrada.overdraft.available)
  const real = cuentaEnPesos(resolveChecking(entrada, null))
  assert.deepEqual(real, esperado, "−25.650 CLP de saldo y 955.415 CLP disponibles sin cupo")
})

test("saldo positivo ⇒ es caja, y la línea sale del cupo guardado", () => {
  const entrada = reading({
    cash: 842_350,
    overdraft: { limit: null, available: 900_000, used: null },
  })
  const cupo = 1_000_000
  const esperado = formulaCuenta(entrada.cash, cupo, entrada.overdraft.available)
  const real = cuentaEnPesos(resolveChecking(entrada, Money.of(cupo, "CLP")))
  assert.deepEqual(real, esperado, "842.350 CLP de saldo y línea de 1.000.000 con 900.000 disponibles")
})

test("saldo sin línea a la vista ⇒ actualiza la caja y deja la línea intacta", () => {
  const entrada = reading({ cash: 500_000 })
  const cupo = 1_000_000
  const esperado = formulaCuenta(entrada.cash, cupo, entrada.overdraft.available)
  const real = cuentaEnPesos(resolveChecking(entrada, Money.of(cupo, "CLP")))
  assert.deepEqual(real, esperado, "500.000 CLP de saldo sin datos de línea")
})

test("sin saldo informado ⇒ null (no se toca la cuenta)", () => {
  const entrada = reading({ cash: null })
  const esperado = formulaCuenta(entrada.cash, null, entrada.overdraft.available)
  const real = resolveChecking(entrada, null)
  assert.equal(real, esperado, "sin saldo ni cupo informado")
})
