import { test } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { Money } from "../../domain/finance/money.ts";
import { applyDebitToCash, applyInternalCredit } from "./email-projection.ts";

const inicial = { caja: -110_517, cupo: 1_000_000, usado: 0, disponible: 1_000_000 };

// Movimiento interno en pesos enteros, positivo al abonar y negativo al cargar.
// Solo se financia el exceso del cargo si la caja partió sin saldo negativo.
function formulaMovimiento(saldos: typeof inicial, movimiento: number) {
  const giro = saldos.caja < 0 ? 0 : Math.max(0, -movimiento - saldos.caja);
  return {
    caja: saldos.caja + movimiento + giro,
    cupo: saldos.cupo,
    usado: saldos.usado + giro,
    disponible: saldos.disponible - giro,
  };
}

test("Fórmula · el saldo confirmado y el giro contra la línea se registran por separado", () => {
  const cuenta = { caja: 300, cupo: 1_000, usado: 100, disponible: 900 };
  const giro = formulaMovimiento(cuenta, -500);
  if (!isDeepStrictEqual(giro, { caja: 0, cupo: 1_000, usado: 300, disponible: 700 }))
    throw new Error(`Con 300 CLP, un cargo de 500 debía girar 200, dio ${JSON.stringify(giro)}`);
  const cargo = formulaMovimiento({ ...cuenta, caja: -300 }, -500);
  if (!isDeepStrictEqual(cargo, { caja: -800, cupo: 1_000, usado: 100, disponible: 900 }))
    throw new Error(`−300 − 500 debía dejar −800 CLP sin giro, dio ${JSON.stringify(cargo)}`);
  const abono = formulaMovimiento(cargo, 850);
  if (!isDeepStrictEqual(abono, { caja: 50, cupo: 1_000, usado: 100, disponible: 900 }))
    throw new Error(`−800 + 850 debía dejar 50 CLP sin pagar la línea, dio ${JSON.stringify(abono)}`);
});

const clp = (n: number) => Money.of(n, "CLP");
const cash = { limitAmount: clp(0), used: clp(0), available: clp(inicial.caja) };
const overdraft = {
  limitAmount: clp(inicial.cupo),
  used: clp(inicial.usado),
  available: clp(inicial.disponible),
};

function saldosCLP({ cash, overdraft }: ReturnType<typeof applyDebitToCash>) {
  assert.ok(overdraft, "la proyección debe conservar la línea");
  return {
    caja: cash.available.toMajor(),
    cupo: overdraft.limitAmount.toMajor(),
    usado: overdraft.used.toMajor(),
    disponible: overdraft.available.toMajor(),
  };
}

test("un cargo posterior no traslada el saldo negativo confirmado a la línea", () => {
  const esperado = formulaMovimiento(inicial, -10_000);
  const next = applyDebitToCash(cash, overdraft, clp(10_000));
  const real = saldosCLP(next);
  assert.deepEqual(real, esperado, "cargo de 10.000 CLP sobre −110.517 CLP");
  assert.deepEqual(next.overdraft, overdraft);
});

test("los abonos reducen el saldo negativo hasta volverlo positivo sin tocar la línea", () => {
  const esperado = formulaMovimiento(inicial, 100_000);
  const first = applyInternalCredit(cash, overdraft, clp(100_000));
  const real = saldosCLP(first);
  assert.deepEqual(real, esperado, "primer abono de 100.000 CLP sobre −110.517 CLP");
  assert.deepEqual(first.overdraft, overdraft);

  const esperadoFinal = formulaMovimiento(esperado, 20_000);
  const next = applyInternalCredit(first.cash, first.overdraft, clp(20_000));
  const realFinal = saldosCLP(next);
  assert.deepEqual(realFinal, esperadoFinal, "segundo abono de 20.000 CLP");
  assert.deepEqual(next.overdraft, overdraft);
});

test("la proyección existente de caja positiva sigue usando la línea por el exceso", () => {
  const saldo = 5_000;
  const esperado = formulaMovimiento({ ...inicial, caja: saldo }, -10_000);
  const next = applyDebitToCash(
    { ...cash, available: clp(saldo) },
    overdraft,
    clp(10_000),
  );
  const real = saldosCLP(next);
  assert.deepEqual(real, esperado, "cargo de 10.000 CLP sobre 5.000 CLP");
});

// Variables: giro nuevo, caja y deuda. Conservación + complementariedad caja/giro.
// El modelo no decide el giro: verifica la salida recibida. Enteros CLP, sin objetivo.
function restriccionesCaja(antes: typeof inicial, movimiento: number, despues: typeof inicial) {
  const errores: string[] = []
  const giro = despues.usado - antes.usado
  if (despues.caja - antes.caja - giro !== movimiento) errores.push("Caja menos giro conserva el movimiento")
  if (despues.cupo !== antes.cupo || despues.disponible + despues.usado !== antes.cupo)
    errores.push("La línea conserva su cupo y separa deuda de disponible")
  if (giro < 0) errores.push("Un movimiento interno no amortiza la línea")
  if ((movimiento >= 0 || antes.caja < 0) && giro !== 0) errores.push("No se gira por abonos ni por caja ya negativa")
  if (movimiento < 0 && antes.caja >= 0 && (despues.caja < 0 || giro * despues.caja !== 0))
    errores.push("Se consume la caja antes de girar solo el exceso")
  return errores
}

test("Modelo · conservación de caja y línea en cada paso", () => {
  const antes = { caja: 300, cupo: 1000, usado: 100, disponible: 900 }
  if (!isDeepStrictEqual(restriccionesCaja(antes, -500, { caja: 0, cupo: 1000, usado: 300, disponible: 700 }), []))
    throw new Error("Giro de 200 CLP válido rechazado")
  if (!isDeepStrictEqual(restriccionesCaja(antes, -500, { caja: 1, cupo: 1000, usado: 300, disponible: 700 }),
    ["Caja menos giro conserva el movimiento", "Se consume la caja antes de girar solo el exceso"]))
    throw new Error("Caja inventada no detectada")
})

test("La caja cruza cero peso a peso y cada paso conserva separada la deuda de línea", () => {
  for (const saldo of [-501, -1, 0, 1, 499, 500, 501]) {
    let estado: ReturnType<typeof applyDebitToCash> = { cash: { ...cash, available: clp(saldo) }, overdraft }
    for (const movimiento of [-500, 1, 499, -501, 502]) {
      const antes = saldosCLP(estado)
      estado = (movimiento < 0 ? applyDebitToCash : applyInternalCredit)(estado.cash, estado.overdraft, clp(Math.abs(movimiento)))
      const real = saldosCLP(estado)
      assert.deepEqual(restriccionesCaja(antes, movimiento, real), [], JSON.stringify({ saldo, movimiento, antes }))
    }
  }
})
