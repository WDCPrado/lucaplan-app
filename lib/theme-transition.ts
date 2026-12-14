import { flushSync } from "react-dom"

// La diagonal hasta la esquina más distante cubre también pantallas apaisadas.
export function revealRadius(
  x: number,
  y: number,
  width: number,
  height: number
) {
  return Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y)))
}

export function revealTheme(origin: Element | null, apply: () => void) {
  const root = document.documentElement
  if (
    !origin ||
    !document.startViewTransition ||
    root.hasAttribute("data-theme-wipe") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    apply()
    return
  }

  const icon = Array.from(origin.querySelectorAll("svg")).find(
    (el) => el.getClientRects().length
  )
  const rect = (icon ?? origin).getBoundingClientRect()
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  const radius = revealRadius(x, y, window.innerWidth, window.innerHeight)
  root.style.setProperty("--theme-origin", `${x}px ${y}px`)
  root.style.setProperty("--theme-radius", `${radius}px`)
  root.setAttribute("data-theme-wipe", "")
  const clear = () => {
    root.removeAttribute("data-theme-wipe")
    root.style.removeProperty("--theme-origin")
    root.style.removeProperty("--theme-radius")
  }
  // next-themes debe pintar su clase antes de capturar la vista nueva.
  const transition = document.startViewTransition(() => flushSync(apply))
  transition.finished.then(clear, clear)
}
