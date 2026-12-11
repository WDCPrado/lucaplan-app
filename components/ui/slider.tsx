"use client"

import {
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react"
import { RangeSlider as GlassRangeSlider } from "@/components/liquid-glass/controls/RangeSlider"
import { getGlassEngine } from "@/components/liquid-glass/engine"
import { RangeSlider } from "./slider-range"
import { useControlGlass } from "./control-glass"
import { GLASS_MAX } from "@/lib/glass-level"
import { cn } from "@/lib/utils"

type SliderProps = ComponentProps<typeof RangeSlider>
const noSubscription = () => () => {}
function observeTheme(listener: () => void) {
  const observer = new MutationObserver(listener)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-theme", "style"],
  })
  return () => observer.disconnect()
}
let lastColour = ""
let rgbColour = "#3291FF"
function primaryColour() {
  const colour = getComputedStyle(document.documentElement)
    .getPropertyValue("--primary")
    .trim()
  if (colour && colour !== lastColour) {
    const ctx = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true })
    if (ctx) {
      ctx.fillStyle = colour
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      rgbColour = `rgb(${r}, ${g}, ${b})`
      lastColour = colour
    }
  }
  return rgbColour
}

export function Slider(props: SliderProps) {
  const level = useControlGlass()
  const [interacting, setInteracting] = useState(false)
  const webgl = useSyncExternalStore(
    noSubscription,
    () => !!getGlassEngine(),
    () => false
  )
  const values = props.value ?? props.defaultValue ?? [0, 100]
  const solid =
    (!interacting && level === GLASS_MAX) ||
    !webgl ||
    values.length !== 1 ||
    !!props.disabled ||
    props.orientation === "vertical"
  const host = useRef<HTMLSpanElement | null>(null)
  const restoreFocus = useRef(false)
  // Switching to the solid thumb must keep keyboard navigation on this same control.
  useLayoutEffect(() => {
    const restore = () => {
      if (restoreFocus.current && document.activeElement === document.body) {
        host.current
          ?.querySelector<HTMLElement>("input[type=range], [role=slider]")
          ?.focus({ preventScroll: true })
      }
    }
    restore()
    // UI SDK releases its old native input in cleanup, after the new thumb has mounted.
    const frame = requestAnimationFrame(restore)
    return () => cancelAnimationFrame(frame)
  }, [solid])
  const shared: SliderProps = {
    ...props,
    ref: (node) => {
      host.current = node
      if (typeof props.ref === "function") return props.ref(node)
      if (props.ref) props.ref.current = node
    },
    onFocusCapture: (event) => {
      restoreFocus.current = true
      props.onFocusCapture?.(event)
    },
    onBlurCapture: (event) => {
      if (
        event.relatedTarget instanceof Node &&
        event.relatedTarget !== document.body &&
        !event.currentTarget.contains(event.relatedTarget)
      )
        restoreFocus.current = false
      props.onBlurCapture?.(event)
    },
  }
  if (solid) return <RangeSlider {...shared} />
  return <LiquidSlider {...shared} onInteractionChange={setInteracting} />
}

function LiquidSlider({
  value,
  defaultValue,
  onValueChange,
  onValueCommit,
  min = 0,
  max = 100,
  step = 1,
  onInteractionChange,
  ref,
  className,
  name,
  "aria-label": label,
  "aria-valuetext": valueText,
  ...props
}: SliderProps & { onInteractionChange: (active: boolean) => void }) {
  const [own, setOwn] = useState(defaultValue?.[0] ?? min)
  const current = value?.[0] ?? own
  const root = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const input = root.current?.querySelector("input[type=range]")
    if (valueText) input?.setAttribute("aria-valuetext", valueText)
    else input?.removeAttribute("aria-valuetext")
  }, [valueText])
  const latest = useRef(current)
  const dirty = useRef(false)
  const committed = useRef(current)
  const colour = useSyncExternalStore(
    observeTheme,
    primaryColour,
    () => "#3291FF"
  )
  const commit = () => {
    onInteractionChange(false)
    if (!dirty.current) return
    dirty.current = false
    if (latest.current === committed.current) return
    committed.current = latest.current
    onValueCommit?.([latest.current])
  }
  return (
    <div
      {...props}
      ref={(node) => {
        root.current = node
        if (typeof ref === "function") return ref(node)
        if (ref) ref.current = node
      }}
      data-slot="slider"
      data-liquid-slider=""
      data-vaul-no-drag=""
      className={cn(
        "liquid-slider flex min-h-11 w-full min-w-0 items-center",
        className
      )}
      onPointerDownCapture={(event) => {
        props.onPointerDownCapture?.(event)
        onInteractionChange(true)
      }}
      onKeyDownCapture={(event) => {
        props.onKeyDownCapture?.(event)
        onInteractionChange(true)
      }}
      onPointerUp={(event) => {
        props.onPointerUp?.(event)
        commit()
      }}
      onPointerCancel={(event) => {
        props.onPointerCancel?.(event)
        commit()
      }}
      onKeyUp={(event) => {
        props.onKeyUp?.(event)
        commit()
      }}
      onBlur={(event) => {
        props.onBlur?.(event)
        commit()
      }}
    >
      <GlassRangeSlider
        value={current}
        onChange={(next) => {
          latest.current = next
          dirty.current = true
          setOwn(next)
          onValueChange?.([next])
        }}
        min={min}
        max={max}
        step={step}
        name={name}
        label={label ?? "Valor"}
        showValue={false}
        size="sm"
        lensScale={0.8}
        color={colour}
      />
      {valueText && (
        <span className="sr-only" aria-live="polite">
          {valueText}
        </span>
      )}
    </div>
  )
}
