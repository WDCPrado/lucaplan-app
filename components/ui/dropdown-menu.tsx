"use client"

import * as React from "react"
import * as Solid from "./dropdown-menu-solid"

const CompletionContext = React.createContext<
  ((open: boolean) => void) | undefined
>(undefined)

export function DropdownMenu({
  onOpenChangeComplete,
  ...props
}: React.ComponentProps<typeof Solid.DropdownMenu> & {
  onOpenChangeComplete?: (open: boolean) => void
}) {
  return (
    <CompletionContext.Provider value={onOpenChangeComplete}>
      <Solid.DropdownMenu {...props} />
    </CompletionContext.Provider>
  )
}

export function DropdownMenuContent(
  props: React.ComponentProps<typeof Solid.DropdownMenuContent>
) {
  const complete = React.useContext(CompletionContext)
  return (
    <Solid.DropdownMenuContent
      {...props}
      onCloseAutoFocus={(event) => {
        props.onCloseAutoFocus?.(event)
        complete?.(false)
      }}
    />
  )
}

export {
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "./dropdown-menu-solid"
