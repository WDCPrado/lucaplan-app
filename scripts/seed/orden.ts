import { existsSync, readdirSync } from "node:fs"

export const PRODUCCION: string[] = []

export const DEMO: [area: string, archivos: string[]][] = [
  ["1-base", ["cuenta-demo.ts"]],
  ["2-casos", ["presupuesto.ts", "recurrentes.ts", "cuentas.ts", "cuotas.ts", "conciliacion.ts", "correo.ts", "plugin.ts", "terceros.ts"]],
]

export function desajustes(dir: URL, lista: string[]): string[] {
  const enDisco = existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    : []
  return [
    ...enDisco.filter((f) => !lista.includes(f)).map((f) => `sobra ${f}`),
    ...lista.filter((f) => !enDisco.includes(f)).map((f) => `falta ${f}`),
  ]
}

export function desajustesDelSeed(raiz = new URL("./", import.meta.url)): string[] {
  const areas = new URL("demo/", raiz)
  const declaradas = DEMO.map(([area]) => area)
  const enDisco = existsSync(areas) ? readdirSync(areas).filter((a) => !a.includes(".")) : []
  return [
    ...desajustes(new URL("produccion/", raiz), PRODUCCION).map((d) => `produccion: ${d}`),
    ...enDisco.filter((a) => !declaradas.includes(a)).map((a) => `demo: sobra el área ${a}`),
    ...DEMO.flatMap(([area, archivos]) => desajustes(new URL(`${area}/`, areas), archivos).map((d) => `demo/${area}: ${d}`)),
  ]
}
