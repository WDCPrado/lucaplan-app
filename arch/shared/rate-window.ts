export function createRateWindow(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>()
  const prune = (now: number) => {
    for (const [k, times] of hits) {
      const fresh = times.filter((t) => now - t < windowMs)
      if (fresh.length === 0) hits.delete(k)
      else hits.set(k, fresh)
    }
  }
  return {
    has(key: string, now = Date.now()): boolean {
      prune(now)
      return hits.has(key)
    },
    take(key: string, now = Date.now()): boolean {
      prune(now)
      const mine = hits.get(key) ?? []
      if (mine.length >= limit) return false
      hits.set(key, [...mine, now])
      return true
    },
    full(key: string, now = Date.now()): boolean {
      return (hits.get(key) ?? []).filter((t) => now - t < windowMs).length >= limit
    },
    size: () => hits.size,
  }
}
