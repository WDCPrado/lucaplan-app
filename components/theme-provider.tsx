"use client"

import * as React from "react"
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes"

// Quién atiende la tecla D: este provider (rutas públicas, solo local) o, dentro de la app,
// AppearanceProvider, que monta su propia ThemeHotkey (la que guarda) y apaga esta.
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
      // El script anti-parpadeo solo sirve en el HTML del servidor (corre antes de pintar). En el
      // cliente React 19 avisa «Encountered a script tag…» al renderizarlo: con type text/plain
      // ya no es un script ejecutable y el aviso no sale. El del servidor sigue intacto.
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
    // Las dos metas de layout.tsx (una por prefers-color-scheme) pasan a decir el mismo color.
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((meta) => meta.setAttribute("content", color))
  }, [theme])

  return null
}

// Campos de texto y menús/listas abiertos (su typeahead usa las letras): ahí la D no es atajo.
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

// La tecla D alterna el tema. Sin `onToggle` (rutas públicas) solo cambia el tema local; dentro de
// la app AppearanceProvider le pasa el suyo, que además lo guarda en la base.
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
