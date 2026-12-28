"use client"

import { useRef, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowUpRight, Check, Minus, Plus } from "lucide-react"
import { toast } from "sonner"
import type { PaceFrequency } from "@/arch/v1/domain/finance/pace.domain"

import { authClient } from "@/lib/auth-client"
import { haptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { claimPush, releasePush } from "@/lib/push"
import { useAppearance } from "@/components/appearance-provider"
import { PushToggle } from "@/components/pwa/push-toggle"
import { InstallAppItem } from "@/components/pwa/install-app-item"
import { AppShell, useOpenProfile } from "./app-shell"
import { Segmented } from "./segmented"
import { IntegrationsGroups, type RedirectUris } from "./integrations/integrations-groups"
import { PasskeysSection } from "./passkeys-section"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import type { BudgetAlert } from "@/arch/v1/domain/notifications/budget-alert.domain"

// Umbrales ofrecidos. Elegir "aviso al 80%" es una decisión discreta, no un continuo. Un umbral
// guardado fuera de esta lista igual aparece como opción (se puede quitar).
const PRESETS = [25, 50, 75, 80, 90, 100]

const CONTROL_ROW =
  "flex min-h-11 items-center gap-3 [&_label]:flex [&_label]:min-h-11 [&_label]:items-center [&_[data-slot=switch]]:after:-inset-y-2.5"
const SECTION_TITLE = "text-screen-title font-semibold tracking-tight"

// Modo oscuro leído del <html> (next-themes pone la clase antes del primer pintado). En el servidor
// no hay <html>: parte apagado y al hidratar toma el real, sin mismatch ni useEffect.
function subscribeDark(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  })
  return () => observer.disconnect()
}
const getDark = () => document.documentElement.classList.contains("dark")

export function SettingsView({
  user,
  alerts: initialAlerts,
  dueDays,
  paceFrequency,
  vapidPublicKey,
  redirectUris,
}: {
  user: { name: string; email: string; initial: string }
  alerts: BudgetAlert[]
  dueDays: number
  paceFrequency: PaceFrequency
  // Vacío = sin claves VAPID en el servidor: se oculta el interruptor de avisos.
  vapidPublicKey: string
  // Integraciones son de la instalación: solo ADMIN las ve (GET/PUT /api/integrations).
  redirectUris: RedirectUris | null
}) {
  const { toggleTheme } = useAppearance()
  const openProfile = useOpenProfile()
  const dark = useSyncExternalStore(subscribeDark, getDark, () => false)

  return (
    <AppShell>
      <div className="@container/settings page-container">
        <div className="grid grid-cols-1 gap-y-7 pt-3 md:pt-5 @min-[50rem]/settings:grid-cols-2 @min-[50rem]/settings:gap-x-[5%] @min-[50rem]/settings:gap-y-10">
          <div className="flex min-w-0 flex-col gap-7">
            <section aria-label="Cuenta" className="md:hidden">
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => openProfile?.()}
                className="press flex min-h-14 w-full items-center gap-3 text-left hover:bg-secondary"
              >
                <span
                  aria-hidden
                  className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-title font-semibold text-primary-foreground"
                >
                  {user.initial}
                </span>
                <span className="grid min-w-0 flex-1">
                  <span className="truncate font-semibold">
                    {user.name || user.email}
                  </span>
                  {user.name && (
                    <span className="truncate text-callout text-ink-2">
                      {user.email}
                    </span>
                  )}
                </span>
                <span className="text-callout font-semibold text-primary">
                  Editar<span className="sr-only"> perfil</span>
                </span>
              </button>
              <InstallAppItem rowClassName="press min-h-11 font-semibold text-primary hover:underline" />
            </section>
            <section
              aria-labelledby="settings-preferences"
              className="grid grid-cols-1 gap-3"
            >
              <h2 id="settings-preferences" className={SECTION_TITLE}>
                Preferencias
              </h2>
              <div className={CONTROL_ROW}>
                <label htmlFor="settings-dark" className="flex-1">
                  Modo oscuro
                </label>
                <Switch
                  id="settings-dark"
                  checked={dark}
                  onCheckedChange={() => {
                    haptic("light")
                    toggleTheme(document.getElementById("settings-dark"))
                  }}
                />
              </div>
              <PaceSection initialFrequency={paceFrequency} />
              <Link
                href="/plugin"
                className="press flex min-h-11 items-center justify-between gap-2 font-semibold text-primary hover:underline"
              >
                Conexiones del plugin
                <ArrowUpRight aria-hidden className="size-4 shrink-0" />
              </Link>
            </section>
            <PasskeysSection />
          </div>
          <section
            aria-labelledby="settings-notifications"
            className="grid min-w-0 grid-cols-1 content-start gap-3"
          >
            <h2 id="settings-notifications" className={SECTION_TITLE}>
              Notificaciones
            </h2>
            {vapidPublicKey && (
              <div>
                <PushToggle
                  vapidPublicKey={vapidPublicKey}
                  className={CONTROL_ROW}
                  describedBy="settings-push-hint"
                />
                <p
                  id="settings-push-hint"
                  className="text-callout text-pretty text-ink-2"
                >
                  Recibe avisos de movimientos, pagos y presupuesto. En iPhone o
                  iPad, abre la app desde la pantalla de inicio.
                </p>
              </div>
            )}
            <DueReminderSection initialDays={dueDays} />
            <BudgetAlertsSection initialAlerts={initialAlerts} />
          </section>
          {redirectUris && (
            <section
              aria-labelledby="settings-integrations"
              className="col-span-full min-w-0"
            >
              <h2
                id="settings-integrations"
                className={cn(SECTION_TITLE, "mb-3")}
              >
                Integraciones
              </h2>
              <IntegrationsGroups redirectUris={redirectUris} />
            </section>
          )}
          <SignOutRow />
        </div>
      </div>
    </AppShell>
  )
}

function SignOutRow() {
  const router = useRouter()
  const [pending, setPending] = useState(false)

  async function signOut() {
    setPending(true)
    try {
      await releasePush()
      // better-auth devuelve el rechazo del servidor en `error`; solo lanza si se cae la red.
      const { error } = await authClient.signOut()
      if (error) throw error
      router.push("/login")
    } catch {
      void claimPush() // sigue dentro: recupera sus avisos
      toast.error("No se pudo cerrar la sesión. Inténtalo de nuevo.")
      setPending(false)
    }
  }

  return (
    <div className="md:hidden">
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <button
            type="button"
            disabled={pending}
            aria-busy={pending || undefined}
            className="press min-h-11 font-semibold text-destructive hover:underline disabled:opacity-45"
          >
            Cerrar sesión
          </button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Cerrar sesión?</AlertDialogTitle>
            <AlertDialogDescription>
              Puedes volver a entrar con un código por correo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="*:px-1">
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={signOut}>
              Cerrar sesión
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// Anticipación del recordatorio de recurrentes y cuotas. Rango del dominio (0–14); 0 = el día del
// cobro. Stepper en vez de slider: son 15 valores enteros y el número es la información.
const DUE_MAX = 14

function DueReminderSection({ initialDays }: { initialDays: number }) {
  const router = useRouter()
  const [days, setDays] = useState(initialDays)
  const [pending, setPending] = useState(false)
  // Lo último que confirmó el servidor: si un guardado falla, se vuelve ahí (no al valor inicial).
  const saved = useRef(initialDays)
  // Un POST por clic convertiría "subir a 5 días" en cinco guardados; se persiste al parar.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function change(next: number) {
    if (next < 0 || next > DUE_MAX) return
    haptic("light")
    setDays(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => commit(next), 500)
  }

  async function commit(value: number) {
    setPending(true)
    try {
      const res = await fetch("/api/due-reminder", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ days: value }),
      })
      if (!res.ok) throw new Error()
      saved.current = value
      router.refresh()
    } catch {
      toast.error("No se pudo guardar la anticipación.")
      setDays(saved.current)
    } finally {
      setPending(false)
    }
  }

  return (
    <div
      role="group"
      aria-labelledby="settings-due"
      className="flex flex-wrap items-center justify-between gap-2"
    >
      <div>
        <h3 id="settings-due" className="font-semibold">
          Pagos por vencer
        </h3>
        <p aria-live="polite" className="text-callout text-ink-2">
          {days === 0
            ? "El mismo día"
            : `${days} día${days === 1 ? "" : "s"} antes`}
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          size="icon-lg"
          disabled={pending || days === 0}
          onClick={() => change(days - 1)}
          aria-label="Reducir la anticipación un día"
        >
          <Minus aria-hidden />
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="icon-lg"
          disabled={pending || days === DUE_MAX}
          onClick={() => change(days + 1)}
          aria-label="Aumentar la anticipación un día"
        >
          <Plus aria-hidden />
        </Button>
      </div>
    </div>
  )
}

const PACE_OPTIONS: { value: PaceFrequency; label: string }[] = [
  { value: "weekly", label: "Semanal" },
  { value: "daily", label: "Diario" },
]

function PaceSection({
  initialFrequency,
}: {
  initialFrequency: PaceFrequency
}) {
  const router = useRouter()
  const [frequency, setFrequency] = useState(initialFrequency)
  const [received, setReceived] = useState(initialFrequency)
  if (received !== initialFrequency) {
    setReceived(initialFrequency)
    setFrequency(initialFrequency)
  }
  const [pending, setPending] = useState(false)

  async function change(next: PaceFrequency) {
    if (next === frequency || pending) return
    haptic("light")
    const prev = frequency
    setFrequency(next)
    setPending(true)
    try {
      const res = await fetch("/api/pace-frequency", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ frequency: next }),
      })
      if (!res.ok) throw new Error()
      router.refresh()
    } catch {
      toast.error("No se pudo guardar la frecuencia.")
      setFrequency(prev)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span>Ritmo de gasto</span>
      <Segmented
        label="Ritmo de gasto"
        value={frequency}
        options={PACE_OPTIONS}
        onChange={change}
        disabled={pending}
        className="grow basis-44 sm:max-w-56"
      />
    </div>
  )
}

function BudgetAlertsSection({
  initialAlerts,
}: {
  initialAlerts: BudgetAlert[]
}) {
  const router = useRouter()
  const [alerts, setAlerts] = useState(initialAlerts)
  const [pending, setPending] = useState<number | null>(null)

  // Presets + los umbrales guardados que no estén en la lista: nada configurado queda oculto.
  const percents = [
    ...new Set([...PRESETS, ...alerts.map((a) => a.percent)]),
  ].sort((a, b) => a - b)

  async function toggle(percent: number) {
    if (pending !== null) return
    const existing = alerts.find((a) => a.percent === percent)
    haptic("light")
    setPending(percent)
    // El mensaje de la API, si trae uno; una caída de red cae al genérico.
    let error: string | null = null
    try {
      if (existing) {
        const res = await fetch(`/api/budget-alerts?id=${existing.id}`, {
          method: "DELETE",
        })
        if (res.ok)
          setAlerts((prev) => prev.filter((a) => a.id !== existing.id))
        else error = "No se pudo eliminar la alerta."
      } else {
        const res = await fetch("/api/budget-alerts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ percent }),
        })
        const body = await res.json().catch(() => null)
        if (res.ok)
          setAlerts((prev) =>
            [...prev, body as BudgetAlert].sort((a, b) => a.percent - b.percent)
          )
        else error = body?.error ?? "No se pudo guardar la alerta."
      }
    } catch {
      error = "No se pudo guardar la alerta."
    } finally {
      setPending(null)
    }
    if (error) toast.error(error)
    else router.refresh()
  }

  return (
    <div
      role="group"
      aria-labelledby="settings-budget"
      aria-describedby="settings-budget-hint"
    >
      <h3 id="settings-budget" className="font-semibold">
        Alertas de presupuesto
      </h3>
      <p
        id="settings-budget-hint"
        className="mb-3 text-callout text-pretty text-ink-2"
      >
        Marca los porcentajes del límite de cada categoría.
      </p>
      <div className="grid grid-cols-3 gap-2">
        {percents.map((p) => {
          const saved = alerts.some((a) => a.percent === p)
          const on = pending === p ? !saved : saved
          return (
            <Button
              key={p}
              type="button"
              variant={on ? "default" : "secondary"}
              aria-pressed={on}
              aria-busy={pending === p || undefined}
              onClick={() => toggle(p)}
              disabled={pending !== null && pending !== p}
              className="min-h-11 gap-1 px-1 tabular-nums"
            >
              {on && <Check aria-hidden />}
              {p}%
            </Button>
          )
        })}
      </div>
    </div>
  )
}
