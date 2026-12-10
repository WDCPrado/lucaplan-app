import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { LiquidButton } from "@/components/ui/liquid-button"
import { ControlGlass } from "@/components/ui/control-glass"

import { cn } from "@/lib/utils"

// Sistema de controles (WDC-188): un alto (--ctl: 44 táctil, 36 con puntero fino), radio 8, texto
// semibold, press a .98 y foco por dentro. Los botones de ícono los dimensiona quien los usa.
const buttonVariants = cva(
  "press group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-body font-semibold whitespace-nowrap outline-none select-none disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:brightness-110",
        outline:
          "border-border bg-card text-foreground hover:border-rule-strong aria-expanded:border-rule-strong",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-surface-3 aria-expanded:bg-surface-3",
        ghost:
          "text-ink-2 hover:bg-secondary hover:text-foreground aria-expanded:bg-secondary aria-expanded:text-foreground",
        destructive: "bg-destructive-soft text-destructive hover:brightness-95",
        link: "text-primary hover:bg-primary-soft",
      },
      size: {
        default:
          "h-(--ctl) gap-2 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        xs: "h-7 gap-1 rounded-sm px-2.5 text-caption has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 px-3 text-callout has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 pointer-coarse:min-h-11",
        lg: "h-11 gap-2 px-5 has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        icon: "size-(--ctl)",
        "icon-xs": "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 pointer-coarse:size-11",
        "icon-lg": "size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  children,
  "data-liquid-popup-trigger": popupTrigger,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    "data-liquid-popup-trigger"?: string
  }) {
  const Comp = asChild ? Slot.Root : "button"

  const glass =
    popupTrigger === undefined &&
    variant !== "link" &&
    (variant !== "ghost" || size?.startsWith("icon"))
  const layer = (
    <ControlGlass
      material={variant === "default" || variant === "destructive" ? "tinted" : "clear"}
      pull
      disabled={props.disabled}
    />
  )
  const content = asChild
    ? (React.Children.only(children) as React.ReactElement<{
        children?: React.ReactNode
      }>)
    : null

  if (!asChild && glass)
    return (
      <LiquidButton
        {...props}
        variant={variant ?? "default"}
        size={size ?? "default"}
        className={cn(
          buttonVariants({ variant, size, className }),
          "rounded-full pointer-coarse:min-h-11"
        )}
      >
        {children}
      </LiquidButton>
    )

  return (
    <Comp
      data-glass-host={glass || popupTrigger !== undefined ? "" : undefined}
      data-liquid-popup-trigger={popupTrigger}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }), glass && "rounded-full")}
      {...props}
    >
      {content ? (
        glass ? (
          React.cloneElement(content, {}, layer, content.props.children)
        ) : (
          content
        )
      ) : (
        <>
          {glass && layer}
          {children}
        </>
      )}
    </Comp>
  )
}

export { Button, buttonVariants }
