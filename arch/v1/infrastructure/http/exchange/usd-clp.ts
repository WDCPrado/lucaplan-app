import type { ExchangeRateProvider } from "../../../domain/finance/exchange.domain.ts"

type Series = { byDay: Map<string, number>; latest: number | null }

const yearCache = new Map<number, Promise<Series | null>>()

const dayKey = (d: Date) => d.toISOString().slice(0, 10)

const SOURCES = ["https://findic.cl/api/dolar", "https://mindicador.cl/api/dolar"]
const TIMEOUT_MS = 4_000
const RETRY_MS = 60_000
const REFRESH_MS = 6 * 60 * 60_000

async function fetchFrom(source: string, year: number): Promise<Series> {
  const res = await fetch(`${source}/${year}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`${source} ${res.status}`)
  const data = (await res.json()) as {
    serie?: { fecha?: string; valor?: number }[]
  }
  const byDay = new Map<string, number>()
  let latest: number | null = null
  for (const p of data.serie ?? []) {
    if (!p.fecha || typeof p.valor !== "number" || p.valor <= 0) continue
    byDay.set(dayKey(new Date(p.fecha)), p.valor)
    if (latest === null) latest = p.valor
  }
  return { byDay, latest }
}

async function fetchYear(year: number): Promise<Series | null> {
  let empty: Series | null = null
  for (const source of SOURCES) {
    const series = await fetchFrom(source, year).catch(() => null)
    if (series?.byDay.size) return series
    empty ??= series
  }
  return empty
}

function seriesForYear(year: number): Promise<Series | null> {
  let s = yearCache.get(year)
  if (!s) {
    s = fetchYear(year).then((series) => {
      const forget = (ms: number) => setTimeout(() => yearCache.delete(year), ms).unref()
      if (!series?.byDay.size) forget(RETRY_MS)
      else if (year >= new Date().getUTCFullYear()) forget(REFRESH_MS)
      return series
    })
    yearCache.set(year, s)
  }
  return s
}

export const exchangeRateProvider: ExchangeRateProvider = {
  async clpPerUsdAt(date) {
    const series = await seriesForYear(date.getUTCFullYear())
    if (!series) return null
    const target = dayKey(date)
    let best: string | null = null
    for (const day of series.byDay.keys())
      if (day <= target && (best === null || day > best)) best = day
    if (best) return series.byDay.get(best) ?? null
    return (await seriesForYear(date.getUTCFullYear() - 1))?.latest ?? null
  },
}
