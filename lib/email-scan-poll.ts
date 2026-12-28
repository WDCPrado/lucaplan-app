export type ScanProgress = { read: number; total: number }

const MAX_CUTS = 5
const RETRY_MS = 3_000

export function appVisibility() {
  let hidden = document.visibilityState !== "visible"
  let wake = () => {}
  const onChange = () => {
    if (document.visibilityState === "visible") wake()
    else hidden = true
  }
  document.addEventListener("visibilitychange", onChange)
  return {
    async resume() {
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
      if (document.visibilityState !== "visible")
        await new Promise<void>((resolve) => { wake = resolve })
      const wasHidden = hidden
      hidden = false
      return wasHidden
    },
    stop: () => document.removeEventListener("visibilitychange", onChange),
  }
}

async function read<T>(request: () => Promise<Response>) {
  try {
    const res = await request()
    const data = (await res.json()) as T & {
      pending?: boolean
      progress?: ScanProgress | null
      error?: string
    }
    return res.ok || data.error ? { ok: res.ok, data } : null
  } catch {
    return null
  }
}

export async function pollScan<T>(
  request: () => Promise<Response>,
  app = appVisibility(),
  onProgress?: (progress: ScanProgress | null) => void
) {
  let cuts = 0
  try {
    for (;;) {
      const answer = await read<T>(request)
      if (answer && !(answer.ok && answer.data.pending)) return answer
      if (answer) {
        cuts = 0
        onProgress?.(answer.data.progress ?? null)
      } else if (cuts === MAX_CUTS) throw new Error("Sin conexión con el servidor")
      else cuts = (await app.resume()) ? 0 : cuts + 1
    }
  } finally {
    app.stop()
  }
}
