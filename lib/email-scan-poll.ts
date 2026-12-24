// Espera el escaneo inicial del correo, que puede tardar minutos. El servidor responde `pending` y
// sigue leyendo; si el teléfono apaga la pantalla o cambia de app, la consulta se corta pero el
// escaneo no: se vuelve a preguntar al regresar en vez de mostrar un error.
const MAX_CUTS = 5
const RETRY_MS = 3_000

async function whenVisible() {
  await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
  if (document.visibilityState === "visible") return
  await new Promise<void>((resolve) => {
    const onChange = () => {
      if (document.visibilityState !== "visible") return
      document.removeEventListener("visibilitychange", onChange)
      resolve()
    }
    document.addEventListener("visibilitychange", onChange)
  })
}

// Una respuesta sin JSON es del proxy, no de la app: cuenta como corte. Los errores de la app
// traen JSON y se entregan de inmediato.
async function read<T>(request: () => Promise<Response>) {
  try {
    const res = await request()
    return { ok: res.ok, data: (await res.json()) as T & { pending?: boolean } }
  } catch {
    return null
  }
}

export async function pollScan<T>(request: () => Promise<Response>, resume = whenVisible) {
  let cuts = 0
  for (;;) {
    const answer = await read<T>(request)
    if (!answer) {
      if (++cuts > MAX_CUTS) throw new Error("Sin conexión con el servidor")
      await resume()
      continue
    }
    cuts = 0
    if (!answer.ok || !answer.data.pending) return answer
  }
}
