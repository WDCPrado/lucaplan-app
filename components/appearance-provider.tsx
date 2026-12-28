"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useTheme } from "next-themes"
import { revealTheme } from "@/lib/theme-transition"
import { toast } from "sonner"

import { ThemeHotkey, useOwnThemeHotkey } from "@/components/theme-provider"
import {
  beginSave,
  createSaveTracker,
  endSave,
  legacyPatch,
  markMigrated,
} from "@/lib/appearance"
import {
  userSettingsSchema,
  type UserSettings,
  type UserSettingsPatch,
} from "@/lib/schemas/user-settings"

type Appearance = {
  toggleTheme: (origin?: Element | null) => void
}

const AppearanceContext = React.createContext<Appearance | null>(null)

export function useAppearance(): Appearance {
  const ctx = React.useContext(AppearanceContext)
  const { resolvedTheme, setTheme } = useTheme()
  return (
    ctx ?? {
      toggleTheme: (origin) =>
        revealTheme(origin ?? null, () =>
          setTheme(resolvedTheme === "dark" ? "light" : "dark")
        ),
    }
  )
}

export function AppearanceProvider({
  initial,
  stored,
  children,
}: {
  initial: UserSettings
  stored: boolean
  children: React.ReactNode
}) {
  const router = useRouter()
  const { resolvedTheme, setTheme } = useTheme()
  const tracker = React.useRef(createSaveTracker(initial))
  useOwnThemeHotkey()

  const apply = React.useCallback(
    (s: Partial<UserSettings>) => {
      if (s.theme) setTheme(s.theme)
    },
    [setTheme]
  )

  const save = React.useCallback(
    async (patch: UserSettingsPatch) => {
      const begun = beginSave(tracker.current, patch)
      tracker.current = begun.tracker
      let confirmed: UserSettings | null = null
      let message: string | undefined
      try {
        const res = await fetch("/api/user-settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        })
        const body = await res.json().catch(() => null)
        if (res.ok) confirmed = userSettingsSchema.parse(body)
        else if (res.status === 422) message = body?.error
      } catch {
        // Red caída o respuesta ilegible: cuenta como fallo.
      }
      const ended = endSave(tracker.current, begun.ticket, confirmed)
      tracker.current = ended.tracker
      if (confirmed) {
        router.refresh()
        return true
      }
      apply(ended.revert)
      toast.error(message ?? "No se pudo guardar la apariencia.")
      return false
    },
    [apply, router]
  )

  const started = React.useRef(false)

  React.useLayoutEffect(() => {
    if (started.current) return
    started.current = true
    const server = tracker.current.saved
    const patch = legacyPatch(server, stored)
    apply({ ...server, ...patch })
    if (!patch) return markMigrated()
    void save(patch).then((ok) => ok && markMigrated())
  }, [apply, save, stored])

  const value = React.useMemo<Appearance>(
    () => ({
      toggleTheme: (origin) => {
        const next = resolvedTheme === "dark" ? "light" : "dark"
        revealTheme(origin ?? null, () => {
          setTheme(next)
          void save({ theme: next })
        })
      },
    }),
    [resolvedTheme, setTheme, save]
  )

  return (
    <AppearanceContext.Provider value={value}>
      <ThemeHotkey onToggle={value.toggleTheme} />
      {children}
    </AppearanceContext.Provider>
  )
}
