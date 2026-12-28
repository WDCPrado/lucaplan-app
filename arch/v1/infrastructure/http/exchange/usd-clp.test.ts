// Corre con: node --test arch/v1/infrastructure/http/exchange/usd-clp.test.ts
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { exchangeRateProvider } from "./usd-clp.ts"

// Años distintos por caso: el módulo guarda la serie por año en memoria.
test("pres-usd-proveedor: si ninguna fuente responde no hay tasa (null), no un 950 fijo", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify({ serie: [{ fecha: "2031-03-07T03:00:00.000Z", valor: 912.34 }] }))
  )
  // Con serie: el sábado 8-mar usa el observado del viernes 7.
  assert.equal(await exchangeRateProvider.clpPerUsdAt(new Date("2031-03-08T00:00:00Z")), 912.34)

  t.mock.method(globalThis, "fetch", async () => { throw new Error("sin red") })
  assert.equal(await exchangeRateProvider.clpPerUsdAt(new Date("2032-03-08T00:00:00Z")), null)
  t.mock.method(globalThis, "fetch", async () => new Response("caído", { status: 503 }))
  assert.equal(await exchangeRateProvider.clpPerUsdAt(new Date("2033-03-08T00:00:00Z")), null)
})

test("pres-usd-serie-vacia: un año sin publicar no se cachea vacío; el 1-ene usa el último observado del 31-dic", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const pedidos: string[] = []
  let publicado = false
  t.mock.method(globalThis, "fetch", async (url: string) => {
    pedidos.push(url)
    if (url.endsWith("/2040"))
      return new Response(JSON.stringify({ serie: publicado ? [{ fecha: "2040-01-02T03:00:00.000Z", valor: 990 }] : [] }))
    return new Response(JSON.stringify({ serie: [
      { fecha: "2039-12-31T03:00:00.000Z", valor: 955.5 },
      { fecha: "2039-12-30T03:00:00.000Z", valor: 950 },
    ] }))
  })
  // 1-ene-2040 sin dato del año: cae al 31-dic-2039.
  assert.equal(await exchangeRateProvider.clpPerUsdAt(new Date("2040-01-01T00:00:00Z")), 955.5)
  assert.equal(await exchangeRateProvider.clpPerUsdAt(new Date("2040-01-02T00:00:00Z")), 955.5)
  assert.equal(pedidos.filter((u) => u.endsWith("/2040")).length, 2)
  publicado = true
  t.mock.timers.tick(60_000)
  assert.equal(await exchangeRateProvider.clpPerUsdAt(new Date("2040-01-02T00:00:00Z")), 990)
  assert.equal(pedidos.filter((u) => u.endsWith("/2040")).length, 3)
  // Y el 1-ene sigue usando el 31-dic aunque 2040 ya tenga datos posteriores.
  assert.equal(await exchangeRateProvider.clpPerUsdAt(new Date("2040-01-01T00:00:00Z")), 955.5)
})

type Fuente = "responde" | "caída" | "vacía"

function restriccionesFuentes(findic: Fuente, mindicador: Fuente, valor: number | null, pedidos: number): string[] {
  const esperado = findic === "responde" ? 1015.18 : mindicador === "responde" ? 1015.2 : null
  const errores: string[] = []
  if (valor !== esperado) errores.push("vale el dólar de la primera fuente que lo tiene y nunca uno inventado")
  if (pedidos !== (findic === "responde" ? 1 : 2)) errores.push("la segunda fuente se consulta solo si la primera no sirve")
  return errores
}

test("Modelo · el dólar sale de la primera fuente que responde", () => {
  if (!isDeepStrictEqual(restriccionesFuentes("caída", "responde", 1015.2, 2), [])) throw new Error("Se rechazó el respaldo")
  if (!isDeepStrictEqual(restriccionesFuentes("caída", "caída", 950, 2),
    ["vale el dólar de la primera fuente que lo tiene y nunca uno inventado"])) throw new Error("Se aceptó una tasa inventada")
})

async function dolarCon(t: TestContext, year: number, findic: Fuente, mindicador: Fuente) {
  let pedidos = 0
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (!url.endsWith(`/${year}`)) throw new Error("sin red")
    pedidos++
    const primera = url.includes("findic.cl")
    const estado = primera ? findic : mindicador
    if (estado === "caída") throw new Error("sin red")
    return new Response(JSON.stringify({
      serie: estado === "vacía" ? [] : [{ fecha: `${year}-12-28`, valor: primera ? 1015.18 : 1015.2 }],
    }))
  })
  const valor = await exchangeRateProvider.clpPerUsdAt(new Date(`${year}-12-28T00:00:00Z`))
  return { valor, pedidos: () => pedidos }
}

test("Si findic no sirve el dólar sale de mindicador, y si ninguna sirve no hay tasa", async (t) => {
  const { valor, pedidos } = await dolarCon(t, 2050, "caída", "responde")
  assert.deepEqual(restriccionesFuentes("caída", "responde", valor, pedidos()), [])
  let year = 2051
  for (const findic of ["responde", "caída", "vacía"] as const)
    for (const mindicador of ["responde", "caída", "vacía"] as const) {
      const r = await dolarCon(t, (year += 2), findic, mindicador)
      assert.deepEqual(restriccionesFuentes(findic, mindicador, r.valor, r.pedidos()), [], `${findic} ${mindicador}`)
    }
})

test("Con las dos fuentes caídas la app espera una vez por minuto y no en cada pantalla", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { valor, pedidos } = await dolarCon(t, 2080, "caída", "caída")
  assert.deepEqual(restriccionesFuentes("caída", "caída", valor, pedidos()), [])
  const dia = new Date("2080-12-28T00:00:00Z")
  await exchangeRateProvider.clpPerUsdAt(dia)
  assert.equal(pedidos(), 2)
  t.mock.timers.tick(60_000)
  await exchangeRateProvider.clpPerUsdAt(dia)
  assert.equal(pedidos(), 4)
})

test("El dólar del año en curso se renueva cada 6 horas y no usa siempre el del arranque", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const primera = await dolarCon(t, 2090, "responde", "caída")
  assert.deepEqual(restriccionesFuentes("responde", "caída", primera.valor, primera.pedidos()), [])
  const dia = new Date("2090-12-28T00:00:00Z")
  t.mock.timers.tick(6 * 60 * 60_000 - 1)
  await exchangeRateProvider.clpPerUsdAt(dia)
  assert.equal(primera.pedidos(), 1)
  t.mock.timers.tick(1)
  await exchangeRateProvider.clpPerUsdAt(dia)
  assert.equal(primera.pedidos(), 2)
})
