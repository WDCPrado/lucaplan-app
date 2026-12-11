"use client"

import { createContext, useContext, type ComponentProps } from "react"
import { Slot } from "radix-ui"
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
} from "@/components/liquid-glass/glass-button-group"
import { useControlGlass } from "./control-glass"
import { GLASS_MAX } from "@/lib/glass-level"

const NativeGroup = createContext(false)
export function ButtonGroup({
  children,
  ...props
}: ComponentProps<typeof GlassButtonGroup>) {
  const native = useControlGlass() !== GLASS_MAX
  return (
    <NativeGroup.Provider value={native}>
      {native ? (
        <GlassButtonGroup material="clear" {...props}>
          {children}
        </GlassButtonGroup>
      ) : (
        <div
          role="group"
          aria-label={props["aria-label"]}
          className={props.className}
        >
          {children}
        </div>
      )}
    </NativeGroup.Provider>
  )
}
export function ButtonGroupItem({
  asChild,
  ...props
}: ComponentProps<typeof GlassButtonGroupItem>) {
  const native = useContext(NativeGroup)
  if (native) return <GlassButtonGroupItem asChild={asChild} {...props} />
  const Comp = asChild ? Slot.Root : "button"
  return <Comp type="button" {...props} />
}
