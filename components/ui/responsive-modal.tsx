"use client"

import * as React from "react"
import { Loader, X } from "lucide-react"
import { Drawer as DrawerPrimitive } from "vaul"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { haptic } from "@/lib/haptics"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

type ModalScopeInfo = {
  id: string
  parentId?: string
  depth: number
  kind: "dialog" | "drawer"
  stable?: boolean
}

const ModalScopeContext = React.createContext<ModalScopeInfo | null>(null)


function useNewModalScope(kind: ModalScopeInfo["kind"]) {
  const parent = React.useContext(ModalScopeContext)
  const instanceId = React.useId()
  return {
    id: `modal-${instanceId}`,
    parentId: parent?.id,
    depth: parent ? parent.depth + 1 : 0,
    kind,
  }
}

function focusPanel(event: Event) {
  event.preventDefault()
  const panel = event.currentTarget as HTMLElement
  panel.focus({ preventScroll: true })
}

function useModalFocus(scope: ModalScopeInfo) {
  const openerRef = React.useRef<HTMLElement | null>(null)
  return {
    onOpenAutoFocus(event: Event) {
      openerRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      focusPanel(event)
    },
    onCloseAutoFocus(event: Event) {
      event.preventDefault()
      const openPanels = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-modal-id][data-state='open']"
        )
      )
      const parentPanel = openPanels.find(
        (panel) => panel.dataset.modalId === scope.parentId
      )
      if (scope.parentId && !parentPanel) return
      if (
        openPanels.some(
          (panel) =>
            panel.dataset.modalId !== scope.id &&
            Number(panel.dataset.modalDepth) >= scope.depth
        )
      )
        return
      const opener = openerRef.current
      if (
        opener?.isConnected &&
        (!parentPanel || parentPanel.contains(opener))
      ) {
        opener.focus({ preventScroll: true })
      } else {
        parentPanel?.focus({ preventScroll: true })
      }
    },
  }
}

function isolateModalEvent(event: React.SyntheticEvent) {
  event.stopPropagation()
}

export type ModalAction = {
  label: React.ReactNode
  plain?: boolean
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>
  form?: string
  onClick?: () => void
  disabled?: boolean
  busy?: boolean
}

function actionProps(action: ModalAction) {
  return {
    ...(action.form
      ? ({ type: "submit", form: action.form } as const)
      : ({ type: "button", onClick: action.onClick } as const)),
    disabled: action.disabled || action.busy,
    "aria-busy": action.busy || undefined,
  }
}

const busySpinner = (className: string) => (
  <Loader
    aria-hidden
    className={cn("animate-spin motion-reduce:animate-none", className)}
  />
)

export function ModalFooter({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  const scope = React.useContext(ModalScopeContext)
  return (
    <div
      data-slot="modal-footer"
      data-modal-owner={scope?.id}
      className={cn(
        "sticky bottom-0 z-10 -mx-(--pad-sheet) mt-4 flex flex-wrap items-center justify-end gap-2 bg-card px-(--pad-sheet) pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-5 max-md:*:flex-1 [&_button]:min-h-12 [&_button]:whitespace-normal",
        className
      )}
    >
      {children}
    </div>
  )
}

export function ModalActions({
  primary,
  cancel,
  className,
}: {
  primary?: ModalAction
  cancel?: ModalAction
  className?: string
}) {
  return (
    <ModalFooter className={className}>
      {cancel && (
        <Button {...actionProps(cancel)} variant="ghost" className="h-auto py-2">
          {cancel.busy && busySpinner("size-4")}
          {cancel.label}
        </Button>
      )}
      {primary && (
        <Button
          {...actionProps(primary)}
          variant={primary.plain ? "secondary" : "default"}
          className="h-auto min-h-(--ctl) min-w-36 py-2 whitespace-normal max-md:grow-[2]!"
        >
          {primary.busy
            ? busySpinner("size-4")
            : primary.icon && <primary.icon aria-hidden className="size-4" />}
          {primary.label}
        </Button>
      )}
    </ModalFooter>
  )
}

export function ModalSection({
  title,
  action,
  footer,
  plain = false,
  className,
  children,
}: {
  title?: React.ReactNode
  action?: React.ReactNode
  footer?: React.ReactNode
  plain?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      {(title || action) && (
        <div className="flex min-h-8 items-center justify-between gap-3">
          {title && (
            <h3 className="min-w-0 flex-1 text-title font-semibold">{title}</h3>
          )}
          {action && <div className="-mr-2 flex shrink-0 items-center">{action}</div>}
        </div>
      )}
      <div className={cn(plain ? "flex min-w-0 flex-col gap-3" : "tone-rows", className)}>
        {children}
      </div>
      {footer && <div className="text-caption text-pretty text-ink-3">{footer}</div>}
    </section>
  )
}

export function ModalDataRow({
  label,
  value,
}: {
  label: React.ReactNode
  value: React.ReactNode
}) {
  return (
    <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border py-2 last:border-b-0">
      <dt className="text-callout text-ink-2">{label}</dt>
      <dd className="ml-auto min-w-0 text-right text-body font-semibold wrap-anywhere tabular-nums">{value}</dd>
    </div>
  )
}

export type ModalHero = {
  label: React.ReactNode
  amount: React.ReactNode
  note?: React.ReactNode
  tone?: "remaining" | "plain" | "warn" | "alert"
  children?: React.ReactNode
}

const heroTone = {
  remaining: "text-remaining",
  plain: "text-foreground",
  warn: "text-warning",
  alert: "text-destructive",
}

function ModalHeroBand({ hero }: { hero: ModalHero }) {
  return (
    <div
      data-slot="modal-hero"
      className="cobalt @container -mx-(--pad-sheet) -mt-2 mb-6 bg-background px-(--pad-sheet) pb-6 text-foreground md:mt-0"
    >
      <p className="text-body text-ink-2 wrap-anywhere">{hero.label}</p>
      <p
        className={cn(
          "font-heading text-[min(3.25rem,14cqi)] leading-[1.05] font-semibold tracking-[-0.03em] whitespace-nowrap",
          heroTone[hero.tone ?? "plain"]
        )}
      >
        {hero.amount}
      </p>
      {hero.note && <div className="mt-1.5 text-callout text-ink-2 wrap-anywhere">{hero.note}</div>}
      {hero.children && <div className="mt-4">{hero.children}</div>}
    </div>
  )
}

export const modalRow = "flex min-h-11 min-w-0 items-center gap-3 px-4 py-2.5 text-body"
export const modalActionRow =
  "press flex min-h-11 w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left text-body hover:bg-surface-3 disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-5 [&_svg]:shrink-0"

export function ModalDangerRow({
  className,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn(
        "h-auto min-h-11 w-full justify-start gap-3 rounded-md px-2 py-2.5 text-left text-callout font-semibold whitespace-normal text-destructive [&_svg:not([class*='size-'])]:size-5 hover:bg-destructive-soft hover:text-destructive aria-expanded:bg-destructive-soft aria-expanded:text-destructive",
        className
      )}
      {...props}
    />
  )
}

function SheetHeader({
  title,
  onClose,
}: {
  title: React.ReactNode
  onClose?: () => void
}) {
  return (
    <DrawerHeader className="flex shrink-0 flex-row items-center gap-2 py-2 pr-2 pl-(--pad-sheet) text-left group-data-[vaul-drawer-direction=bottom]/drawer-content:text-left md:text-left">
      <DrawerTitle className="min-w-0 flex-1 text-screen-title font-semibold tracking-tight wrap-anywhere">
        {title}
      </DrawerTitle>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="press grid size-11 shrink-0 place-items-center rounded-md text-ink-2 hover:bg-secondary hover:text-foreground"
        >
          <X aria-hidden className="size-5" />
          <span className="sr-only">Cerrar</span>
        </button>
      )}
    </DrawerHeader>
  )
}

const sheetContentClass =
  "h-auto rounded-t-(--radius-sheet) bg-card p-0 text-body shadow-sheet outline-none before:hidden data-[vaul-drawer-direction=bottom]:mt-0 data-[vaul-drawer-direction=bottom]:max-h-[calc(96dvh-env(safe-area-inset-top))] motion-reduce:transition-none! motion-reduce:[animation-duration:1ms]!"
const sheetBodyClass =
  "flex min-h-0 min-w-0 flex-1 scroll-pb-24 flex-col overflow-x-hidden overflow-y-auto overscroll-contain px-(--pad-sheet) pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] has-[[data-slot=modal-footer]]:pb-0 [&>*]:min-w-0 [&>*]:shrink-0"

export function ResponsiveModal({
  open,
  onOpenChange,
  title,
  hero,
  children,
  className,
  headerClassName,
  dismissible = true,
  layout = "responsive",
  dismissOnInteractOutside = true,
  primary,
  cancel,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: string
  hero?: ModalHero
  children: React.ReactNode
  className?: string
  headerClassName?: string
  dismissible?: boolean
  layout?: "responsive" | "dialog"
  dismissOnInteractOutside?: boolean
  primary?: ModalAction
  cancel?: ModalAction
}) {
  const isMobile = useIsMobile()
  const parent = React.useContext(ModalScopeContext)
  const asDrawer = layout === "responsive" && isMobile
  const scope = {
    ...useNewModalScope(asDrawer ? "drawer" : "dialog"),
    stable: layout === "dialog" || parent?.stable,
  }
  const focusHandlers = useModalFocus(scope)
  const handleOpenChange = (o: boolean) => {
    if (!o && !dismissible) return
    onOpenChange(o)
  }

  const prevOpen = React.useRef(open)
  React.useEffect(() => {
    if (prevOpen.current !== open) {
      prevOpen.current = open
      haptic("light")
    }
  }, [open])

  const actions = (cancel || primary) && (
    <ModalActions cancel={cancel} primary={primary} />
  )

  if (asDrawer) {
    const DrawerRoot =
      parent?.kind === "drawer" ? DrawerPrimitive.NestedRoot : Drawer
    return (
      <DrawerRoot
        open={open}
        onOpenChange={handleOpenChange}
        dismissible={dismissible}
        repositionInputs={false}
      >
        <ModalScopeContext.Provider value={scope}>
          <DrawerContent
            tabIndex={-1}
            {...focusHandlers}
            aria-describedby={undefined}
            data-product=""
            data-modal-id={scope.id}
            data-modal-parent={scope.parentId}
            data-modal-depth={scope.depth}
            onClick={isolateModalEvent}
            onSubmit={isolateModalEvent}
            className={cn(sheetContentClass, hero && "bg-hero after:bg-card!", className)}
          >
            <div className={cn(hero && "cobalt relative z-1 -mb-px bg-background text-foreground", headerClassName)}>
              <SheetHeader
                title={title}
                onClose={dismissible ? () => handleOpenChange(false) : undefined}
              />
            </div>
            <div className={cn(sheetBodyClass, hero && "bg-[linear-gradient(var(--hero)_0_2px,var(--card)_2px)]")}>
              {hero && <ModalHeroBand hero={hero} />}
              {children}
              {actions}
            </div>
          </DrawerContent>
        </ModalScopeContext.Provider>
      </DrawerRoot>
    )
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <ModalScopeContext.Provider value={scope}>
        <DialogContent
          {...focusHandlers}
          aria-describedby={undefined}
          data-product=""
          data-modal-id={scope.id}
          data-modal-parent={scope.parentId}
          data-modal-depth={scope.depth}
          onClick={isolateModalEvent}
          onSubmit={isolateModalEvent}
          showCloseButton={false}
          onEscapeKeyDown={dismissible ? undefined : (e) => e.preventDefault()}
          onInteractOutside={
            dismissible && dismissOnInteractOutside ? undefined : (e) => e.preventDefault()
          }
          className={cn(
            "flex max-h-[90dvh] scroll-py-24 flex-col gap-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-(--radius-sheet) bg-card p-0 text-body [&>*]:min-w-0 [&>*]:shrink-0",
            layout === "dialog"
              ? "max-w-none sm:max-w-none md:max-w-xl max-md:top-auto max-md:bottom-0 max-md:left-0 max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-b-none max-md:max-h-[calc(96dvh-env(safe-area-inset-top))]"
              : "sm:max-w-xl",
            className
          )}
        >
          <DialogHeader className={cn("sticky top-0 z-10 flex-row items-center justify-between gap-3 bg-card pt-4 pr-4 pb-3 pl-(--pad-sheet)", hero && "cobalt bg-background text-foreground", headerClassName)}>
            <DialogTitle className="min-w-0 text-screen-title font-semibold tracking-tight wrap-anywhere">
              {title}
            </DialogTitle>
            {dismissible && (
              <DialogClose asChild>
                <Button
                  id={`${scope.id}-close`}
                  data-modal-owner={scope.id}
                  data-slot="dialog-close"
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 text-ink-2 hover:text-foreground"
                  aria-label={`Cerrar ${title}`}
                >
                  <X aria-hidden="true" className="size-5" />
                </Button>
              </DialogClose>
            )}
          </DialogHeader>
          <div className="flex min-w-0 flex-col px-(--pad-sheet) pb-(--pad-sheet) has-[[data-slot=modal-footer]]:pb-0">
            {hero && <ModalHeroBand hero={hero} />}
            {children}
            {actions}
          </div>
        </DialogContent>
      </ModalScopeContext.Provider>
    </Dialog>
  )
}

export function ResponsivePopover({
  open,
  onOpenChange,
  title,
  trigger,
  onCloseAutoFocus,
  children,
  align = "start",
  className,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: React.ReactNode
  trigger: React.ReactElement
  onCloseAutoFocus?: () => void
  children: React.ReactNode
  align?: "start" | "center" | "end"
  className?: string
}) {
  const isMobile = useIsMobile()
  const parent = React.useContext(ModalScopeContext)
  const scope = useNewModalScope("drawer")
  if (isMobile && !parent?.stable) {
    const Root = parent?.kind === "drawer" ? DrawerPrimitive.NestedRoot : Drawer
    return (
      <Root open={open} onOpenChange={onOpenChange} repositionInputs={false}>
        <DrawerPrimitive.Trigger asChild>{trigger}</DrawerPrimitive.Trigger>
        <DrawerContent
          tabIndex={-1}
          onOpenAutoFocus={focusPanel}
          onCloseAutoFocus={onCloseAutoFocus}
          aria-describedby={undefined}
          data-product=""
          data-modal-id={scope.id}
          data-modal-parent={scope.parentId}
          data-modal-depth={scope.depth}
          onClick={isolateModalEvent}
          onSubmit={isolateModalEvent}
          className={sheetContentClass}
        >
          <ModalScopeContext.Provider value={scope}>
            <SheetHeader title={title} onClose={() => onOpenChange(false)} />
            <div className={sheetBodyClass}>{children}</div>
          </ModalScopeContext.Provider>
        </DrawerContent>
      </Root>
    )
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align={align}
        aria-label={typeof title === "string" ? title : undefined}
        className={className}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
