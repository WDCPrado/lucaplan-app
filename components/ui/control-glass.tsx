"use client"

import { useSyncExternalStore } from "react"
import {
  GlassLayer,
  type GlassLayerProps,
} from "@/components/liquid-glass/glass-layer"
import {
  GlassLens,
  type GlassLensProps,
} from "@/components/liquid-glass/glass-lens"
import { getGlass, GLASS_MAX, subscribeGlass } from "@/lib/glass-level"

// One subscription shared by every control; the renderer itself also shares one WebGL context.
const listeners = new Set<() => void>()
const queries = [
  "(prefers-reduced-transparency: reduce)",
  "(prefers-contrast: more)",
  "(forced-colors: active)",
]
let cleanup: (() => void) | undefined
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    const notify = () => listeners.forEach((fn) => fn())
    const unsubscribeGlass = subscribeGlass(notify)
    const media = queries.map((q) => window.matchMedia(q))
    media.forEach((q) => q.addEventListener("change", notify))
    cleanup = () => {
      unsubscribeGlass()
      media.forEach((q) => q.removeEventListener("change", notify))
    }
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      cleanup?.()
      cleanup = undefined
    }
  }
}
function snapshot() {
  return getGlass() < GLASS_MAX &&
    !queries.some((q) => window.matchMedia(q).matches)
    ? getGlass()
    : GLASS_MAX
}
export function useControlGlass() {
  return useSyncExternalStore(subscribe, snapshot, () => GLASS_MAX)
}

/** First child of a positioned data-glass-host. CSS remains the fallback and source of colour. */
export function ControlGlass({ disabled, ...props }: GlassLayerProps) {
  const level = useControlGlass()
  return (
    <GlassLayer
      tint={[0.4, 0.55, 0.7, 0.9][level] ?? 1}
      pull={false}
      disabled={disabled || level === GLASS_MAX}
      {...props}
    />
  )
}

export function ControlLens(props: GlassLensProps) {
  const level = useControlGlass()
  return (
    <GlassLens {...props} disabled={props.disabled || level === GLASS_MAX} />
  )
}
