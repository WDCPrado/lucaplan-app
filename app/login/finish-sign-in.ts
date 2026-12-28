export function finishSignIn(data: unknown): string | null {
  if (
    data &&
    typeof data === "object" &&
    "url" in data &&
    typeof data.url === "string"
  ) {
    window.location.assign(data.url)
    return null
  }
  const query = new URLSearchParams(window.location.search)
  if (query.has("sig") && query.has("ba_param"))
    return "No pudimos continuar la conexión. Vuelve al asistente e inicia la conexión de nuevo."
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- documento nuevo intencional
  window.location.assign("/dashboard")
  return null
}
