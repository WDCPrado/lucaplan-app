import assert from "node:assert/strict"
import { getBudgetView, type BudgetViewDTO, type InstallmentPlanDTO } from "../arch/v1/application/finance-use-cases/finance-read.ts"
import { currentBudgetPeriod, rangeOf } from "../arch/v1/application/finance-use-cases/budget-period-use-cases.ts"
import type { getPeriodPlan } from "../arch/v1/application/finance-use-cases/plan-period-use-case.ts"
import { weeksOf, type ChatView } from "../arch/v1/infrastructure/plugin/chat-view/chat-view.ts"
import { CHAT_BLOCKS, CHAT_VIEWS, type PluginToolName } from "../lib/schemas/plugin.ts"
import { todayKey } from "../arch/shared/today.ts"
import { paceFigure } from "../lib/category-pace.ts"
import { formatCLP, currentPeriod } from "../lib/finance-format.ts"

const base = new URL(process.env.DATABASE_URL ?? "http://falta")
assert.ok(["localhost", "127.0.0.1"].includes(base.hostname), "usa una base local")
process.env.BETTER_AUTH_URL ??= "http://localhost:3000"
process.env.BETTER_AUTH_SECRET ??= "secreto-de-prueba-con-mas-de-32-caracteres"
const { prisma } = await import("../arch/v1/infrastructure/database/prisma/client.ts")
const { pluginFinanceExecutor } = await import("../arch/v1/infrastructure/plugin/finance-tools.ts")
const { handlePluginMcp, summarize } = await import("../arch/v1/infrastructure/plugin/mcp-handler.ts")

const { paceFrequencyRepository } = await import("../arch/v1/infrastructure/database/prisma/pace.infrastructure.ts")
const { financePageDeps } = await import("../arch/v1/presentation/finance/finance-http.ts")
const { budgetPeriodRepository } = await import("../arch/v1/infrastructure/database/prisma/budget-period.infrastructure.ts")
const demo = await prisma.user.findUniqueOrThrow({ where: { email: "demo@lucaplan.cl" } })
const actor = { userId: demo.id, clientId: "verificacion", scopes: ["finance:read"] }
const run = <T>(name: PluginToolName, args: object = {}) =>
  pluginFinanceExecutor.execute(actor, name, args as Record<string, unknown>) as Promise<T>
const mostrar = (args: object) => run<ChatView>("lucaplan_mostrar", args)
const publico = async (method: string, params: object = {}) =>
  (await (await handlePluginMcp(new Request(`${new URL(process.env.BETTER_AUTH_URL!).origin}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }))).json())

try {
  const { year, month } = currentPeriod()
  const { budget } = await run<{ budget: BudgetViewDTO }>("lucaplan_ver_presupuesto", { year, month })
  const plans = await run<InstallmentPlanDTO[]>("lucaplan_listar_planes_cuotas")
  const gastos = budget.categories.filter((c) => c.type === "expense")
  const nombres: Record<string, string> = { categoria: gastos[0].id, credito: plans[0].id, cuenta: "crédito" }
  for (const vista of CHAT_VIEWS) {
    const view = await mostrar({ vista, ...(nombres[vista] && { nombre: nombres[vista] }), ...(vista === "compra" && { monto: 10_000 }) })
    assert.ok(view.pieces.length > 0, vista)
    assert.doesNotMatch(summarize("lucaplan_mostrar", view), /undefined|NaN|\[object|null/, vista)
  }

  const texto = async (args: object) => summarize("lucaplan_mostrar", await mostrar(args))
  assert.ok((await texto({ vista: "mes" })).includes(formatCLP(Math.abs(budget.spendable.amount))), "el mes coincide con la app")
  for (const c of gastos) {
    const view = await mostrar({ vista: "categoria", nombre: c.id })
    const hero = view.pieces[0]
    assert.ok(hero.kind === "hero")
    assert.equal(hero.facts.find((f) => f.label === "Gastado")?.value, formatCLP(c.used), c.name)
    const semanas = (hero.columns ?? []).reduce((sum, s) => sum + Number(s.value.replace(/[$.]/g, "")), 0)
    assert.equal(hero.pace?.enabled, c.paceEnabled, c.name)
    assert.equal(semanas, c.paceEnabled ? c.used : 0, `las semanas de ${c.name} suman su gasto, o no van con el ritmo apagado`)
  }
  assert.deepEqual(new Set(gastos.map((c) => c.paceEnabled)), new Set([true, false]), "la demo trae ritmo encendido y apagado")

  const frecuencia = await paceFrequencyRepository.get(demo.id)
  try {
    for (const frequency of ["weekly", "daily"] as const) {
      await paceFrequencyRepository.set(demo.id, frequency)
      const inicio = await getBudgetView(financePageDeps, demo.id, year, month, { frequency, today: todayKey() })
      let comparadas = 0
      const ritmos = (cs: { name: string; pace?: unknown }[]) => Object.fromEntries(cs.map((c) => [c.name, c.pace ?? null]))
      const visto = await run<{ paceFrequency: string; budget: { categories: (BudgetViewDTO["categories"][number] & { paceFigure: unknown })[] } }>("lucaplan_ver_presupuesto", { year, month })
      assert.equal(visto.paceFrequency, frequency)
      assert.deepEqual(ritmos(visto.budget.categories), ritmos(inicio.categories), `ver_presupuesto ${frequency}`)
      assert.deepEqual(visto.budget.categories.map((c) => c.paceFigure), visto.budget.categories.map((c) => paceFigure(c)))
      const { budgetCLP } = await run<Awaited<ReturnType<typeof getPeriodPlan>>>("lucaplan_planificar_periodo", { year, month })
      assert.equal(budgetCLP.paceFrequency, frequency)
      assert.deepEqual(ritmos(budgetCLP.categories), ritmos(inicio.categories.filter((c) => c.inPlan)), `planificar_periodo ${frequency}`)
      assert.deepEqual((budgetCLP.categories as { paceFigure?: unknown }[]).map((c) => c.paceFigure), inicio.categories.filter((c) => c.inPlan).map((c) => paceFigure(c)))
      assert.equal((await run<{ paceFrequency: string }>("lucaplan_ver_configuracion")).paceFrequency, frequency)
      const lista = (await mostrar({ bloques: [{ bloque: "categorias" }] })).pieces[0]
      assert.ok(lista.kind === "section")
      for (const fila of lista.rows) {
        const c = inicio.categories.find((x) => x.name === fila.name)!
        const ritmo = paceFigure(c)
        assert.equal(fila.pace?.frequency, frequency)
        assert.equal(fila.pace?.current?.left ?? null, c.pace?.left ?? null, fila.name)
        assert.equal(/Libre|Exceso|Sin margen/.test(fila.detail ?? ""), ritmo !== null, fila.name)
        if (ritmo) assert.ok(fila.detail!.includes(ritmo.label), fila.detail)
      }
      for (const c of inicio.categories.filter((x) => x.type === "expense")) {
        const ritmo = paceFigure(c)
        for (const args of [{ vista: "categoria", nombre: c.id }, { bloques: [{ bloque: "categoria", nombre: c.id }] }]) {
          const [hero] = (await mostrar(args)).pieces
          assert.ok(hero.kind === "hero")
          if (ritmo) {
            assert.ok(hero.note?.startsWith(ritmo.left === null ? ritmo.label : `${ritmo.label}: ${formatCLP(Math.abs(ritmo.left))}`), `${c.name} ${frequency}: ${hero.note}`)
            comparadas++
          } else assert.doesNotMatch(hero.note ?? "", /al día|Libre|Exceso|Reinicia|Sin margen/, c.name)
        }
      }
      assert.ok(comparadas > 0, `hay ritmo ${frequency} que comparar`)
    }
  } finally {
    await paceFrequencyRepository.set(demo.id, frecuencia ?? "weekly")
  }

  const { mode } = await budgetPeriodRepository.get(demo.id)
  const conRitmo = gastos.find((c) => c.paceEnabled)!
  try {
    for (const modo of ["calendar", "card_cycle"] as const) {
      await budgetPeriodRepository.setMode(demo.id, modo)
      const actual = await currentBudgetPeriod(financePageDeps, demo.id, todayKey())
      const range = await rangeOf(financePageDeps, demo.id, actual.year, actual.month)
      const [hero] = (await mostrar({ vista: "categoria", nombre: conRitmo.id })).pieces
      assert.ok(hero.kind === "hero")
      const inicios = weeksOf({ range }, modo === "card_cycle").map((w) => Number(w.start.slice(8)))
      const dibujados = (hero.columns ?? []).map((c) => parseInt(c.label))
      assert.ok(dibujados.length > 0 && dibujados.every((dia) => inicios.includes(dia)), `semanas en modo ${modo}: ${dibujados} de ${inicios}`)
    }
  } finally {
    await budgetPeriodRepository.setMode(demo.id, mode ?? "calendar")
  }

  const nombreDe: Record<string, string> = { ...nombres, uso_cuenta: nombres.cuenta }
  for (const bloque of CHAT_BLOCKS) {
    const view = await mostrar({ bloques: [{ bloque, ...(nombreDe[bloque] && { nombre: nombreDe[bloque] }), ...(bloque === "compra" && { monto: 10_000 }) }] })
    assert.ok(view.pieces.length > 0 && view.pieces.every((p) => p.block === bloque), bloque)
    assert.doesNotMatch(summarize("lucaplan_mostrar", view), /undefined|NaN|\[object|null|Sin datos/, bloque)
  }
  const mezcla = await mostrar({
    titulo: "Mi mes y dos categorías",
    bloques: [
      { bloque: "disponible" }, { bloque: "cuotas" }, { bloque: "categoria", nombre: gastos[0].id },
      { bloque: "categoria", nombre: gastos[1].id }, { bloque: "movimientos", nombre: gastos[0].name },
    ],
  })
  assert.deepEqual(mezcla.pieces.map((p) => p.block), ["disponible", "cuotas", "categoria", "categoria", "movimientos"])
  const [mes, , una, otraCategoria, ultimos] = mezcla.pieces
  assert.deepEqual([mes], (await mostrar({ vista: "mes" })).pieces.slice(0, 1), "el bloque es el mismo de la pantalla")
  assert.deepEqual(una, (await mostrar({ vista: "categoria", nombre: gastos[0].id })).pieces[0])
  assert.notDeepEqual(una, otraCategoria)
  assert.ok(ultimos.kind === "section" && ultimos.title === `Movimientos de ${gastos[0].name}`)

  const { result: lista } = await publico("tools/list")
  const tool = lista.tools.find((t: { name: string }) => t.name === "lucaplan_mostrar")
  const uri = tool._meta.ui.resourceUri
  assert.equal(lista.tools.filter((t: { _meta: { ui?: object } }) => t._meta.ui).length, 1)
  assert.equal((await publico("resources/list")).result.resources[0].uri, uri)
  const [pagina] = (await publico("resources/read", { uri })).result.contents
  assert.equal((await publico("resources/read", { uri: "ui://lucaplan/vista-1.html" })).result.contents[0].uri, "ui://lucaplan/vista-1.html", "un chat con la dirección anterior conserva la pantalla")
  assert.equal(pagina.mimeType, "text/html;profile=mcp-app")
  assert.ok(!pagina.text.includes(demo.id) && !pagina.text.includes(demo.email), "la página pública no lleva datos")
  assert.ok((await publico("resources/read", { uri: "ui://otra" })).error)
  assert.equal((await publico("tools/call", { name: "lucaplan_mostrar", arguments: { vista: "mes" } })).error, "Conecta tu cuenta de Luca Plan")

  const otra = await prisma.user.create({ data: { id: "vistas-otra", name: "Otra", email: "vistas-otra@example.test" } })
  try {
    const ajeno = (vista: string, nombre?: string) =>
      pluginFinanceExecutor.execute({ ...actor, userId: otra.id }, "lucaplan_mostrar", { vista, ...(nombre && { nombre }) })
    for (const vista of ["categoria", "credito", "cuenta"])
      await assert.rejects(ajeno(vista, nombres[vista]), /Todavía no hay ninguna/, `${vista} ajena`)
    for (const vista of CHAT_VIEWS.filter((v) => !nombres[v] && v !== "compra")) await ajeno(vista)
    const terceros = await pluginFinanceExecutor.execute({ ...actor, userId: otra.id }, "lucaplan_mostrar", { bloques: [{ bloque: "terceros" }] })
    assert.match(summarize("lucaplan_mostrar", terceros), /No tienes plata de terceros apartada/)
    for (const bloque of Object.keys(nombreDe).concat("movimientos"))
      await assert.rejects(
        pluginFinanceExecutor.execute({ ...actor, userId: otra.id }, "lucaplan_mostrar", { bloques: [{ bloque, nombre: nombreDe[bloque] ?? gastos[0].id }] }),
        /Todavía no hay ninguna/, `${bloque} ajeno`)
  } finally {
    await prisma.user.delete({ where: { id: otra.id } })
  }
  console.log("Pantallas del chat verificadas")
} finally {
  await prisma.$disconnect()
}
