import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { appVisibility, pollScan } from "./email-scan-poll.ts"

type Paso = "sigue" | "corte" | "proxy" | "error" | "listo"

// Tabla de decisión: seguir mientras el servidor lee o la conexión se corta (hasta 5 cortes
// seguidos); terminar apenas la app responde con un resultado o con un error propio.
function restriccionesEspera(pasos: Paso[], consultas: number) {
  const errores = []
  const vistos = pasos.slice(0, consultas)
  const final = vistos.at(-1)
  const cortado = (p?: Paso) => p === "corte" || p === "proxy"
  const cortesFinales = vistos.length - 1 - vistos.findLastIndex((p) => !cortado(p))
  if (vistos.slice(0, -1).some((p) => p === "error" || p === "listo")) errores.push("Siguió consultando con la respuesta en mano")
  if (final === "sigue") errores.push("Abandonó un escaneo en curso")
  if (cortado(final) && cortesFinales < 6) errores.push("Se rindió por un corte pasajero")
  if (cortesFinales > 6) errores.push("Insistió sin conexión")
  return errores
}

test("Modelo · la pantalla espera el escaneo aunque la conexión se corte", () => {
  if (!isDeepStrictEqual(restriccionesEspera(["sigue", "corte", "listo"], 3), []))
    throw new Error("Un corte en medio no impide terminar")
  if (!isDeepStrictEqual(restriccionesEspera(["sigue", "corte", "listo"], 2), ["Se rindió por un corte pasajero"]))
    throw new Error("Un corte pasajero no es un error")
  if (!isDeepStrictEqual(restriccionesEspera(["error", "listo"], 2), ["Siguió consultando con la respuesta en mano"]))
    throw new Error("Un error de la app se muestra de inmediato")
})

async function esperar(pasos: Paso[], app?: ReturnType<typeof appVisibility>) {
  let consultas = 0
  let reanudaciones = 0
  const resultado = await pollScan<{ paso?: Paso; error?: string }>(
    async () => {
      const paso = pasos[consultas++]
      if (paso === "corte") throw new TypeError("network error")
      if (paso === "proxy") return Response.json({ code: 502 }, { status: 502 })
      if (paso === "error") return Response.json({ error: "Falló" }, { status: 500 })
      return Response.json(paso === "sigue" ? { pending: true } : { paso })
    },
    app ?? { resume: async () => { reanudaciones++; return false }, stop: () => {} }
  ).catch((e: unknown) => e)
  return { resultado, consultas: () => consultas, reanudaciones }
}

test("Si el teléfono apaga la pantalla durante la revisión, al volver se muestran las cuentas", async () => {
  const pasos: Paso[] = ["sigue", "corte", "proxy", "sigue", "corte", "listo"]
  const real = await esperar(pasos)
  assert.deepEqual(restriccionesEspera(pasos, real.consultas()), [])
  assert.deepEqual(real.resultado, { ok: true, data: { paso: "listo" } })
  assert.equal(real.reanudaciones, 3)
})

async function avancesVistos(respuestas: object[]) {
  const vistos: unknown[] = []
  await pollScan(async () => Response.json(respuestas.shift()), { resume: async () => false, stop: () => {} }, (p) => vistos.push(p))
  return vistos
}

test("Cada consulta actualiza en pantalla cuántos avisos van", async () => {
  const vistos = await avancesVistos([
    { pending: true, progress: null },
    { pending: true, progress: { read: 40, total: 118 } },
    { listo: true },
  ])
  assert.deepEqual(vistos, [null, { read: 40, total: 118 }])
})

test("Un error de la app se muestra al tiro, sin reintentar", async () => {
  const pasos: Paso[] = ["sigue", "error", "listo"]
  const real = await esperar(pasos)
  assert.deepEqual(restriccionesEspera(pasos, real.consultas()), [])
  assert.deepEqual(real.resultado, { ok: false, data: { error: "Falló" } })
})

test("Sin conexión sostenida se deja de insistir y se muestra el error", async () => {
  const pasos: Paso[] = ["sigue", ...Array<Paso>(10).fill("corte")]
  const real = await esperar(pasos)
  assert.deepEqual(restriccionesEspera(pasos, real.consultas()), [])
  assert.ok(real.resultado instanceof Error)
})

test("Salir y volver a la app muchas veces no se toma como falta de conexión", async (t) => {
  const documento = Object.assign(new EventTarget(), { visibilityState: "visible" })
  const mostrar = (estado: string) => {
    documento.visibilityState = estado
    documento.dispatchEvent(new Event("visibilitychange"))
  }
  const global = globalThis as unknown as { document?: unknown }
  global.document = documento
  t.after(() => { delete global.document })
  t.mock.timers.enable({ apis: ["setTimeout"] })

  const pasos: Paso[] = [...Array<Paso>(8).fill("corte"), "listo"]
  const espera = esperar(pasos, appVisibility())
  const turno = () => new Promise((resolve) => setImmediate(resolve))
  for (let i = 0; i < 8; i++) {
    mostrar("hidden") // apaga la pantalla: la consulta se corta
    await turno()
    t.mock.timers.tick(3_000)
    await turno()
    mostrar("visible")
    await turno()
  }
  const real = await espera
  assert.equal(real.consultas(), 9)
  assert.deepEqual(real.resultado, { ok: true, data: { paso: "listo" } })
})
