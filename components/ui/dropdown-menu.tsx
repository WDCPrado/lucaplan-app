"use client"

import * as React from "react"
import { MenuTrigger } from "@ui-sdk/react/menu"
import {
  GlassDropdownMenu,
  GlassDropdownMenuTrigger,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
} from "@/components/liquid-glass/glass-dropdown-menu"
import {
  GlassPopupAnchor,
  GlassPopupContext,
} from "@/components/liquid-glass/glass-popup"
import { useControlGlass } from "./control-glass"
import { GLASS_MAX } from "@/lib/glass-level"
import { cn } from "@/lib/utils"
import * as Solid from "./dropdown-menu-solid"

const CompletionContext = React.createContext<
  ((open: boolean) => void) | undefined
>(undefined)
const NativeContext = React.createContext(false)
const ContainerContext = React.createContext<
  (element: HTMLElement | undefined) => void
>(() => {})

function DropdownMenu({
  children,
  ...props
}: React.ComponentProps<typeof Solid.DropdownMenu> & {
  onOpenChangeComplete?: (open: boolean) => void
}) {
  const level = useControlGlass()
  const [container, setContainer] = React.useState<HTMLElement>()
  const native = level !== GLASS_MAX
  return (
    <NativeContext.Provider value={native}>
      <ContainerContext.Provider value={setContainer}>
        <CompletionContext.Provider value={props.onOpenChangeComplete}>
          {native ? (
            <GlassDropdownMenu tempo="quick" container={container} {...props}>
              {children}
            </GlassDropdownMenu>
          ) : (
            <Solid.DropdownMenu
              open={props.open}
              defaultOpen={props.defaultOpen}
              onOpenChange={props.onOpenChange}
            >
              {children}
            </Solid.DropdownMenu>
          )}
        </CompletionContext.Provider>
      </ContainerContext.Provider>
    </NativeContext.Provider>
  )
}

function DropdownMenuTrigger({
  asChild,
  children,
  ...props
}: React.ComponentProps<typeof Solid.DropdownMenuTrigger>) {
  const native = React.useContext(NativeContext)
  const popup = React.useContext(GlassPopupContext)
  const setContainer = React.useContext(ContainerContext)
  const ref = React.useCallback(
    (node: HTMLElement | null) => {
      // Keep a popup inside its Radix/Vaul parent focus scope, including the browser's top layer.
      setContainer(
        node?.closest<HTMLElement>("[data-modal-id], [role=dialog]") ??
          undefined
      )
    },
    [setContainer]
  )
  if (!native)
    return (
      <Solid.DropdownMenuTrigger asChild={asChild} {...props}>
        {children}
      </Solid.DropdownMenuTrigger>
    )
  if (!asChild)
    return (
      <GlassDropdownMenuTrigger ref={ref} {...props}>
        {children}
      </GlassDropdownMenuTrigger>
    )
  const child = React.Children.only(children) as React.ReactElement<{
    children?: React.ReactNode
    className?: string
  }>
  return (
    <MenuTrigger
      ref={ref}
      {...props}
      render={React.cloneElement(child, {
        "data-glass-host": "",
        "data-liquid-popup-trigger": "",
        className: cn(child.props.className, "relative rounded-full"),
        children: (
          <>
            {popup && <GlassPopupAnchor popup={popup} />}
            <span className="inline-flex items-center gap-[inherit]">
              {child.props.children}
            </span>
          </>
        ),
      } as Record<string, unknown>)}
    />
  )
}

function DropdownMenuContent({
  className,
  collisionPadding,
  ...props
}: React.ComponentProps<typeof Solid.DropdownMenuContent>) {
  const native = React.useContext(NativeContext)
  const complete = React.useContext(CompletionContext)
  return native ? (
    <GlassDropdownMenuContent
      data-slot="dropdown-menu-content"
      className={cn(
        "liquid-menu z-50 max-w-[calc(100vw-2rem)] text-foreground",
        className
      )}
      collisionPadding={
        typeof collisionPadding === "number"
          ? collisionPadding
          : Math.max(
              8,
              ...Object.values(collisionPadding ?? {}).filter(
                (v): v is number => v !== undefined
              )
            )
      }
      {...props}
    />
  ) : (
    <Solid.DropdownMenuContent
      className={className}
      {...props}
      onCloseAutoFocus={(event) => {
        props.onCloseAutoFocus?.(event)
        complete?.(false)
      }}
    />
  )
}

function DropdownMenuItem({
  variant,
  className,
  ...props
}: React.ComponentProps<typeof Solid.DropdownMenuItem> & {
  variant?: "default" | "destructive"
}) {
  const native = React.useContext(NativeContext)
  return native ? (
    <GlassDropdownMenuItem
      data-slot="dropdown-menu-item"
      destructive={variant === "destructive"}
      className={cn(
        "min-h-11 text-callout data-[destructive]:text-destructive [&_svg]:order-last [&_svg]:ml-auto",
        className
      )}
      {...props}
    />
  ) : (
    <Solid.DropdownMenuItem
      variant={variant}
      className={className}
      {...props}
    />
  )
}

function DropdownMenuLabel(props: React.ComponentProps<"div">) {
  const native = React.useContext(NativeContext)
  return native ? (
    <div
      data-glass-item=""
      {...props}
      className={cn("px-3.5 py-2.5 text-caption text-ink-3", props.className)}
    />
  ) : (
    <Solid.DropdownMenuLabel {...props} />
  )
}
function DropdownMenuSeparator(
  props: React.ComponentProps<typeof GlassDropdownMenuSeparator>
) {
  const native = React.useContext(NativeContext)
  return native ? (
    <GlassDropdownMenuSeparator {...props} />
  ) : (
    <Solid.DropdownMenuSeparator {...props} />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
}
