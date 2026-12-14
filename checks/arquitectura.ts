// node checks/arquitectura.ts revisa el árbol de trabajo, incluidos los archivos nuevos.
import { readdirSync, readFileSync } from "node:fs"
import { posix as ruta, resolve } from "node:path"
import ts from "typescript"

type Capa = "domain" | "application" | "shared" | "route"
type Infraccion = {
  archivo: string
  linea: number
  regla: Capa
  mensaje: string
}

const omitidos =
  /(^|\/)(generated|node_modules|__tests__|tests?)(\/|$)|\.(test|spec)\.[^.]+$/

function capaDe(archivo: string): Capa | undefined {
  if (omitidos.test(archivo)) return
  if (archivo.startsWith("arch/shared/")) return "shared"
  if (/^app\/api\/(.*\/)?route\.[jt]sx?$/.test(archivo)) return "route"
  const capa = /^arch\/v\d+\/([^/]+)\//.exec(archivo)?.[1]
  if (capa === "domain" || capa === "application") return capa
}

// Las declaraciones de tipo también crean dependencias entre capas.
function modulo(nodo: ts.Node) {
  if (ts.isImportDeclaration(nodo) || ts.isExportDeclaration(nodo))
    return nodo.moduleSpecifier
  if (ts.isImportTypeNode(nodo) && ts.isLiteralTypeNode(nodo.argument))
    return nodo.argument.literal
  if (ts.isExternalModuleReference(nodo)) return nodo.expression
  if (
    ts.isCallExpression(nodo) &&
    (nodo.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(nodo.expression) && nodo.expression.text === "require"))
  )
    return nodo.arguments[0]
}

function soloTipos(nodo: ts.Node) {
  if (ts.isImportTypeNode(nodo)) return true
  const entrada = ts.isImportDeclaration(nodo) ? nodo.importClause : undefined
  const salida = ts.isExportDeclaration(nodo) ? nodo : undefined
  if (entrada?.isTypeOnly || salida?.isTypeOnly) return true
  const nombres = entrada?.namedBindings ?? salida?.exportClause
  return (
    !entrada?.name &&
    nombres &&
    (ts.isNamedImports(nombres) || ts.isNamedExports(nombres)) &&
    nombres.elements.length > 0 &&
    nombres.elements.every((e) => e.isTypeOnly)
  )
}

function permitido(archivo: string, capa: Capa, origen: string, nodo: ts.Node) {
  const destino = origen.startsWith("@/")
    ? ruta.normalize(origen.slice(2))
    : origen.startsWith(".")
      ? ruta.join(ruta.dirname(archivo), origen)
      : undefined

  // Las rutas componen adaptadores en database/prisma, pero el cliente es del adaptador.
  if (
    /^@prisma\//.test(origen) ||
    /(^|\/)prisma(\/(client|generated)([./]|$)|\.[jt]s$|$)/.test(destino ?? "")
  )
    return false
  if (capa === "route") return true
  if (!destino)
    return (
      capa === "application" && (origen === "zod" || origen === "node:crypto")
    )
  if (destino.startsWith("arch/shared/")) return true
  if (capa === "shared") return false

  const version = archivo.split("/")[1]
  if (destino.startsWith(`arch/${version}/domain/`)) return true
  // lib comparte contratos con el frontend y cálculos puros con los casos de uso.
  if (capa === "domain")
    return (
      /^lib\/(schemas\/|[^/]+-schemas(\.ts)?$)/.test(destino) && soloTipos(nodo)
    )
  return (
    destino.startsWith(`arch/${version}/application/`) ||
    /^lib\/(schemas\/|(?:[^/]+-schemas|plan-total|financial-health|finance-format)(?:\.ts)?$)/.test(destino)
  )
}

function ioDirecta(nodo: ts.Node, capa: Capa) {
  if (
    ts.isNewExpression(nodo) &&
    ts.isIdentifier(nodo.expression) &&
    nodo.expression.text === "PrismaClient"
  )
    return "new PrismaClient"
  if (
    capa !== "route" &&
    ts.isCallExpression(nodo) &&
    ts.isIdentifier(nodo.expression) &&
    nodo.expression.text === "fetch"
  )
    return "fetch"

  if (
    !ts.isPropertyAccessExpression(nodo) &&
    !ts.isElementAccessExpression(nodo)
  )
    return
  if (!ts.isIdentifier(nodo.expression)) return
  const objeto = nodo.expression.text
  if (objeto === "prisma") return "prisma"
  if (capa === "route") return
  const clave = ts.isPropertyAccessExpression(nodo)
    ? nodo.name.text
    : ts.isStringLiteralLike(nodo.argumentExpression)
      ? nodo.argumentExpression.text
      : undefined
  if (objeto === "globalThis" && clave === "fetch") return "globalThis.fetch"
  if (objeto === "process" && clave === "env") return "process.env"
  if (objeto === "console" && capa !== "application") return "console"
}

export function infracciones(archivo: string, codigo: string): Infraccion[] {
  const capa = capaDe(archivo)
  if (!capa) return []
  const fuente = ts.createSourceFile(archivo, codigo, ts.ScriptTarget.Latest)
  const errores: Infraccion[] = []
  const visitar = (nodo: ts.Node) => {
    const spec = modulo(nodo)
    const origen = spec && ts.isStringLiteralLike(spec) ? spec.text : undefined
    const problema =
      origen && !permitido(archivo, capa, origen, nodo)
        ? `dependencia de ${origen}`
        : ioDirecta(nodo, capa)
    if (problema) {
      const linea =
        fuente.getLineAndCharacterOfPosition(nodo.getStart(fuente)).line + 1
      const correccion =
        capa === "route"
          ? "usa el repositorio a través del caso de uso"
          : capa === "shared"
            ? "mantén shared puro e independiente de las capas"
            : "usa un puerto del dominio e implementa la IO en infraestructura"
      errores.push({
        archivo,
        linea,
        regla: capa,
        mensaje: `${problema} — ${correccion}`,
      })
    }
    ts.forEachChild(nodo, visitar)
  }
  visitar(fuente)
  return errores
}

function revisar(directorio: string): Infraccion[] {
  return readdirSync(directorio, { withFileTypes: true }).flatMap((entrada) => {
    const archivo = ruta.join(directorio, entrada.name)
    if (omitidos.test(archivo)) return []
    if (entrada.isDirectory()) return revisar(archivo)
    if (
      !entrada.isFile() ||
      !/\.[cm]?[jt]sx?$/.test(archivo) ||
      !capaDe(archivo)
    )
      return []
    return infracciones(archivo, readFileSync(archivo, "utf8"))
  })
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const errores = ["arch", "app/api"].flatMap(revisar)
  for (const { archivo, linea, regla, mensaje } of errores)
    console.error(`${archivo}:${linea} [${regla}] ${mensaje}`)
  console.log(`arquitectura: ${errores.length} infracciones`)
  process.exitCode = errores.length ? 1 : 0
}
