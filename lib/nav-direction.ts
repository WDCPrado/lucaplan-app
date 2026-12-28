export type NavDirection = "up" | "down" | "forward" | "back"

export function navDirection(
  from: string,
  to: string,
  tabs: string[] // href de cada pestaña, en el orden de la navegación
): NavDirection | null {
  if (from === to) return null
  const tab = (p: string) =>
    tabs.findIndex((h) => p === h || p.startsWith(h + "/"))
  const a = tab(from)
  const b = tab(to)
  const depth = (p: string, t: number) =>
    p.split("/").filter(Boolean).length + (t < 0 ? 1 : 0) // fuera de las pestañas = más adentro
  const da = depth(from, a)
  const db = depth(to, b)
  if (a >= 0 && b >= 0 && a !== b && da === 1 && db === 1)
    return b > a ? "down" : "up"
  return db >= da ? "forward" : "back"
}

/** La vuelta de un movimiento: el atrás del navegador deshace el último en sentido contrario. */
export const reverseNav: Record<NavDirection, NavDirection> = {
  up: "down",
  down: "up",
  forward: "back",
  back: "forward",
}
