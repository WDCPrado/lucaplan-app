"use client"

import { LogoMark } from "@/components/logo-mark"
import { toast } from "sonner"

import * as React from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { navDirection, reverseNav, type NavDirection } from "@/lib/nav-direction"
import { useAppearance } from "@/components/appearance-provider"
import {
  Home,
  Sun,
  Moon,
  LogOut,
  UserRound,
  Repeat,
  Settings,
  ChevronsUpDown,
  Search,
  List,
} from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ResponsivePopover, modalActionRow } from "@/components/ui/responsive-modal"

import { cn } from "@/lib/utils"
import { PrivacyNotice } from "@/components/privacy-notice"
import { claimPush, releasePush } from "@/lib/push"
import { haptic } from "@/lib/haptics"
import { authClient } from "@/lib/auth-client"
import { InstallAppItem } from "@/components/pwa/install-app-item"
import { TransactionSearch } from "./transaction-search"
import { TransactionModal } from "./transaction-modal"
import { MonthNav } from "./month-nav"
import { ProfileSheet } from "./profile-sheet"
import type {
  AccountDTO,
  AmountBoundsDTO,
  CategoryDTO,
  TransactionDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

// Solo rutas que existen. Presupuestos vive como sección del dashboard y Cuotas como sección de
// Recurrentes; cuando sean páginas propias, se agregan aquí.
export type NavKey = "inicio" | "recurrentes" | "movimientos" | "configuracion"

const NAV: {
  key: NavKey
  label: string
  Icon: typeof Home
  href: string
}[] = [
  { key: "inicio", label: "Inicio", Icon: Home, href: "/dashboard" },
  {
    key: "recurrentes",
    label: "Recurrentes",
    Icon: Repeat,
    href: "/recurring",
  },
  {
    key: "movimientos",
    label: "Movimientos",
    Icon: List,
    href: "/movements",
  },
  // Un solo nombre por sección: el mismo en la barra lateral, la inferior y el título.
  { key: "configuracion", label: "Ajustes", Icon: Settings, href: "/settings" },
]

// El perfil no es una ruta: es una hoja (ProfileSheet) que se abre desde la fila de la cuenta en
// Ajustes (móvil) y desde el menú de la cuenta del sidebar (escritorio).
// Ancho relativo de cada pestaña: las etiquetas largas («Recurrentes», «Movimientos») reciben más
// que las cortas, así a 375 px entran completas a 12 px sin cortarse. Bajo 375 px «Movimientos» pasa
// a «Movim.» (`short`), nunca a «…».
const TAB: Partial<Record<NavKey, { weight: number; short?: string }>> = {
  inicio: { weight: 0.8 },
  recurrentes: { weight: 1.2 },
  movimientos: { weight: 1.2, short: "Movim." },
  configuracion: { weight: 0.8 },
}
const BOTTOM_NAV = NAV.map((n) => ({
  ...n,
  weight: TAB[n.key]?.weight ?? 1,
  short: TAB[n.key]?.short,
}))

function navKeyOf(pathname: string): NavKey | undefined {
  return NAV.find(
    (n) => pathname === n.href || pathname.startsWith(n.href + "/")
  )?.key
}

// Huecos de la barra persistente donde cada vista deja sus acciones (el MonthNav): uno en la
// topbar de escritorio y otro en la fila superior móvil. La vista los llena con un portal, así la
// barra no se monta ni se desmonta al navegar.
type Slots = { desktop: HTMLElement | null; mobile: HTMLElement | null }
const SlotsContext = React.createContext<Slots | null>(null)

// Abre la hoja del perfil, que vive una vez en el AppFrame. Fuera del marco (mocks) no hay hoja.
const OpenProfileContext = React.createContext<(() => void) | null>(null)
export const useOpenProfile = () => React.useContext(OpenProfileContext)

// Escribiendo en un campo o con un diálogo abierto, las teclas son de ese campo o diálogo.
function shortcutBlocked(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null
  return (
    !!target?.closest("input, textarea, select, [contenteditable=true]") ||
    !!document.querySelector('[role="dialog"], [role="alertdialog"]')
  )
}

type User = {
  name: string
  initial: string
  email?: string
  deletionDate?: string | null // ISO; hay una solicitud de borrado pendiente
}

// Marco de las pantallas con sesión (layout de app/(app)): sidebar, topbar, fila superior móvil,
// barra inferior y búsqueda viven aquí una sola vez y no se desmontan entre rutas, así sus
// transiciones siguen de una vista a otra. La búsqueda es global: la barra superior y los atajos "/" y Ctrl/⌘+K la abren desde cualquier vista.
export function AppFrame({
  user,
  accounts,
  categories,
  amountBounds,
  currentPeriod,
  policyNotice = false,
  children,
}: {
  user: User
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  amountBounds: AmountBoundsDTO
  // Período en curso según el modo; con él el marco llena la fila de las vistas sin selector de mes.
  currentPeriod: {
    year: number
    month: number
    cycleRange?: { start: string; end: string }
  }
  policyNotice?: boolean // cambió la política de privacidad y esta persona aún no cierra el aviso
  children: React.ReactNode
}) {
  const router = useRouter()
  const [searchOpen, setSearchOpen] = React.useState(false)
  // Movimiento elegido en la búsqueda: su editor se abre anidado dentro de ella.
  const [searchTx, setSearchTx] = React.useState<TransactionDTO | null>(null)
  // Los huecos se guardan desde su ref callback (no desde un efecto): al tenerlos, las vistas
  // montan sus portales en el render siguiente.
  const [desktopSlot, setDesktopSlot] = React.useState<HTMLElement | null>(null)
  const [mobileSlot, setMobileSlot] = React.useState<HTMLElement | null>(null)
  const slots = React.useMemo(
    () => ({ desktop: desktopSlot, mobile: mobileSlot }),
    [desktopSlot, mobileSlot]
  )
  // Sin haptic propio: ResponsiveModal ya vibra al abrir.
  const openSearch = React.useCallback(() => setSearchOpen(true), [])
  const [profileOpen, setProfileOpen] = React.useState(false)
  const openProfile = React.useCallback(() => setProfileOpen(true), [])

  async function signOut() {
    await releasePush()
    // Mismo cierre que Ajustes: el rechazo del servidor llega en `error`, no como excepción.
    const { error } = await authClient
      .signOut()
      .catch(() => ({ error: true }))
    if (error) {
      void claimPush() // sigue dentro: recupera sus avisos
      return toast.error("No se pudo cerrar la sesión. Inténtalo de nuevo.")
    }
    router.push("/login")
  }

  React.useEffect(() => void claimPush(), [])

  useNavDirection()

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (shortcutBlocked(e)) return
      const key = e.key.toLowerCase()
      if (key === "/" || (key === "k" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return (
    <SlotsContext.Provider value={slots}>
      <OpenProfileContext.Provider value={openProfile}>
        <Chrome
          user={user}
          onSignOut={signOut}
          onProfile={openProfile}
          onSearch={openSearch}
          desktopSlotRef={setDesktopSlot}
          mobileSlotRef={setMobileSlot}
          idle={
            <MonthNav
              period={currentPeriod}
              current={currentPeriod}
              cycleRange={currentPeriod.cycleRange}
              onNavigate={() => {}}
              disabled
            />
          }
        >
          <PrivacyNotice show={policyNotice} />
          {children}
        </Chrome>
        <TransactionSearch
          open={searchOpen}
          detailOpen={searchTx !== null}
          onOpenChange={setSearchOpen}
          categories={categories}
          accounts={accounts}
          amountBounds={amountBounds}
          onOpenTransaction={setSearchTx}
        >
          {searchOpen && (
            <TransactionModal
              tx={searchTx}
              categories={categories}
              accounts={accounts}
              onOpenChange={(o) => !o && setSearchTx(null)}
            />
          )}
        </TransactionSearch>
        <ProfileSheet
          open={profileOpen}
          onOpenChange={setProfileOpen}
          user={user}
        />
      </OpenProfileContext.Provider>
    </SlotsContext.Provider>
  )
}

// Deja en <html> hacia dónde va la próxima navegación (`data-nav-dir`, que lee la view transition
// de AppShell en globals.css), antes de que llegue la página: en el clic de cualquier enlace interno
// que cambia de ruta (captura, antes de su onClick: Link y la barra inferior siempre hacen
// preventDefault y navegan ellos, así que defaultPrevented no sirve para saber si hubo navegación) y
// en el atrás/adelante del navegador. Una pila corta de lo visitado hace que el atrás deshaga el
// último movimiento en sentido contrario («Ver todos ›» entra desde la derecha; volver, desde la
// izquierda). Un enlace puede forzar la suya con `data-nav`. La marca se borra cuando la ruta ya
// cambió y la transición terminó, así un router.push posterior sin enlace no hereda una vieja.
function useNavDirection() {
  const pathname = usePathname()
  const markId = React.useRef(0)

  React.useEffect(() => {
    const tabs = NAV.map((n) => n.href)
    const root = document.documentElement
    const stack: { path: string; dir: NavDirection | null }[] = [
      { path: location.pathname, dir: null },
    ]
    let stale: ReturnType<typeof setTimeout> | undefined
    const mark = (dir: NavDirection | null) => {
      const id = ++markId.current
      clearTimeout(stale)
      if (!dir) return void delete root.dataset.navDir
      root.dataset.navDir = dir
      // ponytail: si la navegación nunca llega (cancelada), la marca caduca sola; una página que
      // tarde más que esto en llegar entra sin desplazamiento.
      stale = setTimeout(() => {
        if (markId.current === id) delete root.dataset.navDir
      }, 5000)
    }
    const push = (path: string, dir: NavDirection | null) => {
      stack.push({ path, dir })
      if (stack.length > 20) stack.shift()
    }
    function onClick(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.("a[href]")
      if (!(a instanceof HTMLAnchorElement) || a.origin !== location.origin) return
      if ((a.target && a.target !== "_self") || a.hasAttribute("download")) return
      const from = location.pathname
      if (a.pathname === from) return // misma ruta (query, #hash): no hay desplazamiento
      const forced = a.dataset.nav as NavDirection | undefined
      const dir = forced ?? navDirection(from, a.pathname, tabs)
      mark(dir)
      push(a.pathname, dir)
    }
    function onPop() {
      const to = location.pathname
      const top = stack[stack.length - 1]
      if (top.path === to) return mark(null)
      if (stack.length > 1 && stack[stack.length - 2].path === to) {
        stack.pop()
        return mark(top.dir && reverseNav[top.dir])
      }
      const dir = navDirection(top.path, to, tabs)
      push(to, dir)
      mark(dir)
    }
    document.addEventListener("click", onClick, true)
    window.addEventListener("popstate", onPop)
    return () => {
      clearTimeout(stale)
      delete document.documentElement.dataset.navDir
      document.removeEventListener("click", onClick, true)
      window.removeEventListener("popstate", onPop)
    }
  }, [])

  // Llegó la ruta nueva: la transición ya arrancó con la marca. Se borra al terminar el
  // deslizamiento y su margen; borrarla antes cortaría la animación, que lee
  // `data-nav-dir` mientras corre. Si otra navegación marcó entretanto, se respeta la suya.
  React.useEffect(() => {
    const root = document.documentElement
    if (!root.dataset.navDir) return
    const id = markId.current
    const t = setTimeout(() => {
      if (markId.current === id) delete root.dataset.navDir
    }, 400)
    return () => clearTimeout(t)
  }, [pathname])
}

// Dentro del AppFrame solo cuentan `actions` y `children`; lo demás es para los mocks de /design,
// que dibujan el marco completo.
type AppShellProps = {
  user?: User
  active?: NavKey
  onNavigate?: (key: NavKey) => void
  onSignOut?: () => void
  title?: string
  actions?: React.ReactNode // barra superior: el selector de mes u otros
  children: React.ReactNode
}

// Lo que cada vista declara de su marco. Dentro del AppFrame solo aporta sus acciones, por portal a
// los huecos de la barra persistente; usuario, título y cierre de sesión los pone el marco (el
// título sale de la ruta). Sin marco (mocks de /design) dibuja el marco completo.
export function AppShell({ actions, children, ...props }: AppShellProps) {
  const slots = React.useContext(SlotsContext)
  if (!slots)
    return (
      <Chrome {...props} actions={actions}>
        {children}
      </Chrome>
    )
  return (
    <>
      {/* Cambio de pantalla: el contenido de la vista que sale y el de la que entra se deslizan
          (clase `nav`, globals.css); dentro de la misma ruta (mes, `?tx=`, refresh) no anima. */}
      <React.ViewTransition enter="nav" exit="nav" default="none">
        {children}
      </React.ViewTransition>
      {actions && slots.desktop && createPortal(actions, slots.desktop)}
      {actions && slots.mobile && createPortal(actions, slots.mobile)}
    </>
  )
}

// La cabecera persiste entre rutas y comparte el selector de período en ambos tamaños.
function Chrome({
  user,
  active,
  onNavigate,
  onSignOut,
  onProfile,
  onSearch,
  title: titleProp,
  actions,
  desktopSlotRef,
  mobileSlotRef,
  idle,
  children,
}: Omit<AppShellProps, "actions"> & {
  actions?: React.ReactNode
  idle?: React.ReactNode // el MonthNav deshabilitado: ocupa el hueco cuando la vista no trae acciones
  onSearch?: () => void
  onProfile?: () => void
  desktopSlotRef?: (el: HTMLElement | null) => void
  mobileSlotRef?: (el: HTMLElement | null) => void
}) {
  const desktopBar = "h-16 shrink-0 border-b border-border"
  const pathname = usePathname()
  const title =
    titleProp ?? NAV.find((n) => n.key === navKeyOf(pathname))?.label

  return (
    <TooltipProvider delayDuration={0}>
      <SidebarProvider
        style={{
          "--sidebar-width": "clamp(12rem, 17vw, 15rem)",
          "--sidebar-width-icon": "4rem",
        } as React.CSSProperties}
      >
        <Sidebar collapsible="icon">
          <SidebarHeader className={cn(desktopBar, "justify-center px-6 group-data-[collapsible=icon]:px-2")}>
            <Link
              href="/dashboard"
              aria-label="Luca Plan, Inicio"
              className="flex min-h-11 items-center gap-2 text-screen-title font-semibold tracking-tight whitespace-nowrap text-foreground group-data-[collapsible=icon]:justify-center"
            >
              <LogoMark />
              <span className="group-data-[collapsible=icon]:hidden">Luca Plan</span>
            </Link>
          </SidebarHeader>

          <SidebarContent className="px-3 pt-6 group-data-[collapsible=icon]:overflow-y-auto group-data-[collapsible=icon]:px-2">
            <SidebarGroup className="p-0">
              <nav aria-label="Navegación principal">
                <NavMenu active={active} onNavigate={onNavigate} />
              </nav>
            </SidebarGroup>
          </SidebarContent>

          <SidebarFooter className="border-t border-sidebar-border p-3 group-data-[collapsible=icon]:px-2">
            {user && (
              <UserMenu user={user} onSignOut={onSignOut} onProfile={onProfile} />
            )}
          </SidebarFooter>
        </Sidebar>

        <SidebarInset className="min-w-0 bg-background">
          <div
            style={{ viewTransitionName: "app-topbar" }}
            className="desktop-top-bar sticky top-0 z-10 hidden shrink-0 bg-background md:block"
          >
            <header className={cn(desktopBar, "flex items-center gap-3 px-[max(2rem,calc((100%-var(--page-max))/2+2rem))]")}>
              <SidebarTrigger className="-ml-2 size-(--ctl) shrink-0 text-ink-2 hover:text-primary" />
              {title && (
                <h1 className="mr-3 text-title font-semibold tracking-tight max-lg:sr-only">{title}</h1>
              )}
              {/* Las acciones de la vista (el selector de mes) van junto al título; sin ellas, el mismo
                  selector deshabilitado con el período en curso. La búsqueda global, al final. */}
              <div
                ref={desktopSlotRef}
                className="peer flex min-w-0 items-center empty:hidden"
              >
                {actions}
              </div>
              {idle && (
                <div className="hidden min-w-0 items-center peer-empty:flex">
                  {idle}
                </div>
              )}
              {/* Búsqueda global: abre el mismo modal que el botón de la barra móvil. */}
              {onSearch && (
                <button
                  type="button"
                  onClick={onSearch}
                  aria-label="Buscar movimientos"
                  title="Buscar (/ o Ctrl K)"
                  className="ml-auto flex h-(--ctl) w-(--ctl) shrink-0 items-center justify-center gap-2 text-callout text-ink-2 hover:border-primary hover:text-primary xl:w-64 xl:justify-start xl:border-b xl:border-rule-strong"
                >
                  <Search className="size-4 shrink-0" />
                  <span className="hidden flex-1 text-left xl:inline">
                    Buscar movimientos
                  </span>
                  <kbd className="hidden font-mono text-caption text-ink-3 xl:inline">
                    /
                  </kbd>
                </button>
              )}
            </header>
          </div>
          <div
            style={{ viewTransitionName: "app-top-mobile" }}
            className="top-bar pwa-safe-top sticky top-0 z-20 flex items-center gap-1 border-b border-border bg-background px-2 py-2 md:hidden"
          >
            {user && (
              <UserMenu
                user={user}
                onSignOut={onSignOut}
                onProfile={onProfile}
                compact
              />
            )}
            {title && <h1 className="sr-only">{title}</h1>}
            <div className="grid min-h-11 min-w-0 flex-1 items-center *:col-start-1 *:row-start-1">
              {idle && (
                <div className="top-idle flex w-full min-w-0">
                  {idle}
                </div>
              )}
              <div
                ref={mobileSlotRef}
                data-top-actions
                className="flex w-full min-w-0"
              >
                {actions}
              </div>
            </div>
            {onSearch && (
              <button
                type="button"
                onClick={onSearch}
                aria-label="Buscar movimientos"
                className="press grid size-11 shrink-0 place-items-center rounded-sm text-foreground hover:bg-secondary"
              >
                <Search aria-hidden className="size-5" />
              </button>
            )}
          </div>
          <div className="min-w-0 flex-1 pb-[calc(6rem+var(--tab-bar-inset))] md:pb-0">
            {children}
          </div>
        </SidebarInset>

        <BottomNav
          active={active}
          onNavigate={onNavigate}
        />
      </SidebarProvider>
    </TooltipProvider>
  )
}

// Nav del sidebar: links a rutas reales. El item activo se deriva del pathname (el prop
// `active` solo lo fuerza, para mocks). En móvil cierra el drawer al navegar.
function NavMenu({
  active,
  onNavigate,
}: {
  active?: NavKey
  onNavigate?: (key: NavKey) => void
}) {
  const pathname = usePathname()
  const { isMobile, setOpenMobile } = useSidebar()
  const activeKey = active ?? navKeyOf(pathname)

  return (
    <SidebarMenu className="gap-1">
      {NAV.map(({ key, label, Icon, href }) => (
        <SidebarMenuItem key={key}>
          <SidebarMenuButton
            asChild
            isActive={activeKey === key}
            tooltip={label}
            className="h-11 gap-3 rounded-sm text-body transition-colors data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none data-active:focus-visible:outline-primary-foreground! group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! [&_svg]:size-5"
          >
            <Link
              href={href}
              aria-current={activeKey === key ? "page" : undefined}
              prefetch
              onClick={() => {
                haptic("light")
                onNavigate?.(key)
                if (isMobile) setOpenMobile(false)
                if (pathname === href)
                  window.scrollTo({ top: 0 })
              }}
            >
              <Icon />
              <span className="group-data-[collapsible=icon]:sr-only">{label}</span>
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}

// Barra sólida de borde a borde; el contenido respeta las áreas seguras del teléfono.
function BottomNav({
  active,
  onNavigate,
}: {
  active?: NavKey
  onNavigate?: (key: NavKey) => void
}) {
  const pathname = usePathname()
  const router = useRouter()
  // Toque optimista: la pestaña tocada se marca al instante, sin esperar a que llegue la página.
  // Dura lo que dura la navegación (su transición); al terminar —llegó, falló o se volvió atrás—
  // manda el pathname.
  const [optimisticKey, setOptimisticKey] = React.useOptimistic(
    navKeyOf(pathname)
  )
  const activeKey = active ?? optimisticKey

  return (
    <nav
      aria-label="Navegación principal"
      style={{ viewTransitionName: "app-tabbar" }}
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-background pr-[env(safe-area-inset-right)] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] md:hidden"
    >
      {BOTTOM_NAV.map(({ key, label, short, weight, Icon, href }) => {
        const isActive = activeKey === key
        return (
          <Link
            key={key}
            href={href}
            prefetch
            aria-current={isActive ? "page" : undefined}
            onClick={(e) => {
              haptic("light")
              onNavigate?.(key)
              if (pathname === href) {
                window.scrollTo({ top: 0 })
                return
              }
              // Ctrl/⌘/Shift/Alt-clic sigue siendo del navegador (pestaña nueva, descargar).
              if (
                e.button !== 0 ||
                e.metaKey ||
                e.ctrlKey ||
                e.shiftKey ||
                e.altKey
              )
                return
              e.preventDefault()
              React.startTransition(() => {
                setOptimisticKey(key)
                router.push(href)
              })
            }}
            style={{ flexGrow: weight }}
            className="relative flex min-h-15 min-w-0 basis-0 flex-col items-center justify-center gap-1 pt-1 text-ink-2 hover:text-primary aria-[current=page]:font-semibold aria-[current=page]:text-primary"
          >
            {isActive && <span aria-hidden className="absolute inset-x-3 top-0 h-0.5 bg-primary" />}
            <Icon className="size-5 shrink-0" />
            {short ? (
              <span className="text-caption whitespace-nowrap">
                <span className="max-[375px]:sr-only">{label}</span>
                <span aria-hidden className="min-[375px]:hidden">{short}</span>
              </span>
            ) : (
              <span className="text-caption whitespace-nowrap">{label}</span>
            )}
          </Link>
        )
      })}
    </nav>
  )
}

// Menú de la cuenta: en el pie del sidebar de escritorio y, `compact`, en el avatar de la barra
// superior móvil. Nace de su botón. El tema vive aquí (y en Ajustes), no en la barra.
function UserMenu({
  user,
  onSignOut,
  onProfile,
  compact = false,
}: {
  user: User
  onSignOut?: () => void
  onProfile?: () => void
  compact?: boolean
}) {
  const { toggleTheme } = useAppearance()
  // «Perfil» abre la hoja recién cuando el menú terminó de cerrarse y Radix devolvió el foco a su
  // botón: así la hoja lo guarda como opener y, al cerrarla, el foco vuelve ahí y no a <body>.
  const pendingProfile = React.useRef(false)
  const [sheetOpen, setSheetOpen] = React.useState(false)

  function openPendingProfile() {
    if (!pendingProfile.current) return
    pendingProfile.current = false
    onProfile?.()
  }

  // Móvil: el avatar abre la hoja «Tu cuenta» desde abajo, con filas de 48 px.
  if (compact) {
    const row = cn(modalActionRow, "min-h-12")
    return (
      <ResponsivePopover
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onCloseAutoFocus={openPendingProfile}
        title="Tu cuenta"
        trigger={
          <button
            type="button"
            aria-label={"Cuenta de " + (user.name || user.email || "")}
            className="press grid size-11 shrink-0 place-items-center rounded-sm"
          >
            <span className="grid size-9 place-items-center rounded-sm bg-secondary text-callout font-semibold text-foreground">
              {user.initial}
            </span>
          </button>
        }
      >
        <div className="flex min-w-0 items-center gap-3 pb-4">
          <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-secondary text-callout font-semibold text-foreground">
            {user.initial}
          </span>
          <span className="grid min-w-0">
            <span className="truncate font-semibold">{user.name || user.email}</span>
            {user.name && user.email && (
              <span className="truncate text-callout text-ink-2">{user.email}</span>
            )}
          </span>
        </div>
        <div className="tone-rows">
          {onProfile && (
            <button
              type="button"
              className={row}
              onClick={() => {
                pendingProfile.current = true
                setSheetOpen(false)
              }}
            >
              <UserRound aria-hidden className="text-ink-2" />
              Perfil
            </button>
          )}
          <button
            type="button"
            className={row}
            onClick={(event) => {
              haptic("light")
              toggleTheme(event.currentTarget)
            }}
          >
            <Sun aria-hidden className="hidden text-ink-2 [html.dark_&]:block" />
            <Moon aria-hidden className="text-ink-2 [html.dark_&]:hidden" />
            <span className="hidden [html.dark_&]:inline">Tema claro</span>
            <span className="[html.dark_&]:hidden">Tema oscuro</span>
          </button>
          {/* Solo aparece si hay vía de instalación y la app no corre ya instalada */}
          <InstallAppItem rowClassName={row} />
        </div>
        <div className="tone-rows mt-3">
          <button
            type="button"
            className={cn(row, "font-semibold text-destructive hover:bg-destructive-soft")}
            onClick={() => {
              setSheetOpen(false)
              onSignOut?.()
            }}
          >
            <LogOut aria-hidden />
            Cerrar sesión
          </button>
        </div>
      </ResponsivePopover>
    )
  }

  return (
    <DropdownMenu onOpenChangeComplete={(open) => {
      if (!open) openPendingProfile()
    }}>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton
          size="lg"
          aria-label={"Cuenta de " + (user.name || user.email || "")}
          className="min-h-14 rounded-sm px-2 group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:min-h-0 group-data-[collapsible=icon]:justify-center data-[state=open]:bg-secondary [&_svg]:size-4"
        >
          <Avatar className="size-9 shrink-0 rounded-sm after:hidden group-data-[collapsible=icon]:size-8">
            <AvatarFallback className="rounded-sm bg-secondary text-callout font-semibold text-foreground">
              {user.initial}
            </AvatarFallback>
          </Avatar>
          <div className="grid min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">
            <span className="truncate text-callout font-semibold text-foreground">
              {user.name || user.email}
            </span>
            {user.email && (
              <span className="truncate text-caption text-ink-3">
                {user.email}
              </span>
            )}
          </div>
          <ChevronsUpDown className="ml-auto text-ink-3 group-data-[collapsible=icon]:hidden" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        className="w-60"
      >
        <DropdownMenuLabel className="font-normal">
          <div className="grid leading-tight">
            <span className="truncate text-callout font-semibold text-foreground">
              {user.name || user.email}
            </span>
            {user.email && (
              <span className="truncate text-caption text-ink-3">
                {user.email}
              </span>
            )}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {onProfile && (
          <DropdownMenuItem
            onSelect={() => {
              pendingProfile.current = true
            }}
          >
            <UserRound className="size-4" />
            Perfil
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault() // no cerrar el menú al alternar
            haptic("light")
            toggleTheme(e.currentTarget instanceof Element ? e.currentTarget : null)
          }}
        >
          {/* icono/texto por CSS anclado al <html> (next-themes): [html.dark_&] mira solo el tema
              real. Sin mismatch de hidratación ni useEffect. */}
          <Sun className="hidden size-4 [html.dark_&]:block" />
          <Moon className="size-4 [html.dark_&]:hidden" />
          <span className="hidden [html.dark_&]:inline">Tema claro</span>
          <span className="[html.dark_&]:hidden">Tema oscuro</span>
        </DropdownMenuItem>
        {/* Solo aparece si hay vía de instalación y la app no corre ya instalada */}
        <InstallAppItem />
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => onSignOut?.()}>
          <LogOut className="size-4" />
          Cerrar sesión
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
