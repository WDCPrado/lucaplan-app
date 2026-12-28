"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { MonitorDown, Share, SquarePlus } from "lucide-react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { haptic } from "@/lib/haptics"
import { IconTile } from "@/components/finance/blocks"

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
}

let installedInSession = false
function subscribeStandalone(onChange: () => void): () => void {
  const media = window.matchMedia("(display-mode: standalone)")
  const onInstalled = () => {
    installedInSession = true
    onChange()
  }
  media.addEventListener("change", onChange)
  window.addEventListener("appinstalled", onInstalled)
  return () => {
    media.removeEventListener("change", onChange)
    window.removeEventListener("appinstalled", onInstalled)
  }
}
function getStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean }
  return (
    installedInSession ||
    window.matchMedia("(display-mode: standalone)").matches ||
    nav.standalone === true
  )
}

export function InstallAppItem({
  rowClassName,
}: { rowClassName?: string } = {}) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(
    null
  )
  const [iosHelp, setIosHelp] = useState(false)
  const standalone = useSyncExternalStore(
    subscribeStandalone,
    getStandalone,
    () => true
  )
  const isIOS =
    typeof navigator !== "undefined" &&
    (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1))

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
    }
    window.addEventListener("beforeinstallprompt", onPrompt)
    return () => window.removeEventListener("beforeinstallprompt", onPrompt)
  }, [])

  if (standalone || (!deferred && !isIOS)) return null

  function install() {
    haptic("light")
    if (deferred) void deferred.prompt()
    else setIosHelp(true)
  }

  return (
    <>
      {rowClassName ? (
        <button type="button" onClick={install} className={rowClassName}>
          Instalar Luca Plan
        </button>
      ) : (
        <DropdownMenuItem
          onSelect={(e) => {
            haptic("light")
            if (deferred) {
              void deferred.prompt()
              return
            }
            e.preventDefault()
            setIosHelp(true)
          }}
        >
          <MonitorDown className="size-4" />
          Instalar Luca Plan
        </DropdownMenuItem>
      )}

      {iosHelp && (
        <ResponsiveModal
          className="sm:max-w-md"
          open
          onOpenChange={(o) => !o && setIosHelp(false)}
          title="Instalar Luca Plan"
        >
          <div className="flex flex-col gap-4">
            <p className="text-ink-2">
              En iPhone y iPad la instalación se hace desde Safari, en dos
              pasos:
            </p>
            <ol className="flex flex-col gap-3">
              <li className="flex items-center gap-3 text-body">
                <IconTile>
                  <Share aria-hidden="true" />
                </IconTile>
                Toca el botón <strong>Compartir</strong> en la barra de Safari.
              </li>
              <li className="flex items-center gap-3 text-body">
                <IconTile>
                  <SquarePlus aria-hidden="true" />
                </IconTile>
                Elige <strong>Agregar a pantalla de inicio</strong>.
              </li>
            </ol>
            <p className="text-callout text-ink-3">
              Luca Plan quedará como app en tu pantalla de inicio, con su propio
              icono y ventana.
            </p>
          </div>
        </ResponsiveModal>
      )}
    </>
  )
}
