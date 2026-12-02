import { isValidClosing } from "../../../../shared/billing-cycle.ts"

export type Holiday = { date: string; name: string }

// Solo se acepta una respuesta completa y válida; no se borra el calendario previo ante un fallo.
export function parseHolidays(payload: unknown, year: number): Holiday[] {
  if (!payload || typeof payload !== "object") throw new Error("Boostr: respuesta inválida")
  const { status, data } = payload as { status?: unknown; data?: unknown }
  if (status !== "success" || !Array.isArray(data) || data.length === 0) throw new Error("Boostr: calendario vacío o inválido")
  const days = new Map<string, Holiday>()
  for (const raw of data) {
    if (!raw || typeof raw !== "object") throw new Error("Boostr: fila inválida")
    const { date, title, type, extra } = raw as Record<string, unknown>
    if (typeof date !== "string" || typeof title !== "string" || !title.trim() || !isValidClosing(year, Number(date.slice(5,7)), date)) throw new Error("Boostr: fecha o nombre inválido")
    // No contar feriados exclusivos de bancos ni regionales identificados por el proveedor.
    if (/bancari|regional|comunal/i.test([title, type, extra].join(" "))) continue
    if (date.endsWith("-12-31")) continue
    days.set(date, { date, name: title.trim() })
  }
  if (!days.has(`${year}-01-01`) || !days.has(`${year}-12-25`)) throw new Error("Boostr: calendario anual incompleto")
  return [...days.values()]
}

export async function fetchHolidays(year: number, request = fetch): Promise<Holiday[]> {
  const response = await request(`https://api.boostr.cl/holidays/${year}.json`, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`Boostr: HTTP ${response.status}`)
  return parseHolidays(await response.json(), year)
}
