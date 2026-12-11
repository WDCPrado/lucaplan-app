"use client"

import type { ComponentProps } from "react"
import { GlassButton } from "@/components/liquid-glass/glass-button"
import { useControlGlass } from "./control-glass"
import { GLASS_MAX } from "@/lib/glass-level"

/** Upstream's button, including its pill, press/pull physics and label transitions. */
export function LiquidButton({
  variant,
  size,
  children,
  ...props
}: ComponentProps<"button"> & {
  variant: string
  size: string
}) {
  const level = useControlGlass()
  const button = (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      {...props}
    >
      {children}
    </button>
  )
  if (level === GLASS_MAX) return button
  return (
    <GlassButton
      asChild
      material={
        variant === "default" || variant === "destructive" ? "tinted" : "clear"
      }
      size={
        size === "lg"
          ? "lg"
          : size === "sm" || size === "xs" || size.startsWith("icon")
            ? "sm"
            : "md"
      }
      tint={[0.2, 0.35, 0.5, 0.8][level]}
      pull
    >
      {button}
    </GlassButton>
  )
}
