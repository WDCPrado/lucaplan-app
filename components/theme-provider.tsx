"use client"

import * as React from "react"
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes"

const HotkeyOwnerContext = React.createContext<(owned: boolean) => void>(
  () => {}
)

function useOwnThemeHotkey() {
  const setOwned = React.useContext(HotkeyOwnerContext)
  React.useEffect(() => {
    setOwned(true)
    return () => setOwned(false)
  }, [setOwned])
}

function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  const [hotkeyOwned, setHotkeyOwned] = React.useState(false)

  return (
    <NextThemesProvider
      attribute={["class", "data-theme"]}
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
      scriptProps={{
        type: typeof window === "undefined" ? "text/javascript" : "text/plain",
      }}
      {...props}
    >
      <ThemeColor />
      {!hotkeyOwned && <ThemeHotkey />}
      <HotkeyOwnerContext.Provider value={setHotkeyOwned}>
        {children}
      </HotkeyOwnerContext.Provider>
    </NextThemesProvider>
  )
}

function ThemeColor() {
  const { resolvedTheme, forcedTheme } = useTheme()
  const theme = forcedTheme ?? resolvedTheme

  React.useEffect(() => {
    if (!theme) return
    const color = theme === "dark" ? "#1B315F" : "#224ADF"
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((meta) => meta.setAttribute("content", color))
  }, [theme])

  return null
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.closest('[role="menu"], [role="listbox"], [role="combobox"]') !==
      null
  )
}

function ThemeHotkey({ onToggle }: { onToggle?: () => void }) {
  const { resolvedTheme, setTheme } = useTheme()

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) {
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return
      }

      if (event.key?.toLowerCase() !== "d") {
        return
      }

      if (isTypingTarget(event.target)) {
        return
      }

      if (onToggle) onToggle()
      else setTheme(resolvedTheme === "dark" ? "light" : "dark")
    }

    window.addEventListener("keydown", onKeyDown)

    return () => {
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [resolvedTheme, setTheme, onToggle])

  return null
}

export { ThemeProvider, ThemeHotkey, useOwnThemeHotkey }
