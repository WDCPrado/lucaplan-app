"use client"

import Link from "next/link"
import { useRef, useState } from "react"
import { Menu, Moon, Sun, X } from "lucide-react"
import { useAppearance } from "@/components/appearance-provider"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { cta } from "./landing-data"
import styles from "./landing.module.css"
import { LogoMark } from "@/components/logo-mark"

const links = [
  ["#como-funciona", "Cómo funciona"],
  ["#plan", "La app"],
  ["#asistente", "Tu asistente"],
  ["#conecta", "Seguridad"],
  ["#preguntas", "Preguntas"],
] as const

export function LandingNav({ signupOpen }: { signupOpen: boolean }) {
  const { toggleTheme } = useAppearance()
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const navLinks = links.map(([href, label]) => (
    <a
      key={href}
      href={href}
      onClick={() => setOpen(false)}
      className="flex min-h-11 items-center text-ink-2 transition-colors hover:text-primary"
    >
      {label}
    </a>
  ))

  return (
    <nav
      aria-label="Principal"
      className="cobalt sticky top-0 z-40 bg-background text-foreground pt-[env(safe-area-inset-top)]"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false)
          toggle.current?.focus()
        }
      }}
    >
      <div
        className={`${styles.wrap} flex min-h-16 items-center justify-between gap-2 lg:min-h-20`}
      >
        <Link
          href="/"
          onClick={() => setOpen(false)}
          className="flex min-h-11 items-center gap-2 text-title font-semibold tracking-tight whitespace-nowrap"
        >
          <LogoMark />
          Luca Plan
        </Link>
        <div className="hidden gap-5 text-callout lg:flex xl:gap-8">
          {navLinks}
        </div>
        <div className="flex items-center gap-1 sm:gap-4">
          <button
            type="button"
            aria-label="Cambiar tema"
            className="grid size-11 place-items-center text-ink-2 hover:text-primary"
            onClick={(event) => toggleTheme(event.currentTarget)}
          >
            <Sun aria-hidden className="hidden size-5 dark:block" />
            <Moon aria-hidden className="size-5 dark:hidden" />
          </button>
          <Link
            href={cta.enter.href}
            className="flex min-h-11 items-center font-medium hover:text-primary"
          >
            {cta.enter.label}
          </Link>
          {signupOpen && (
            <Link
              href={cta.create.href}
              className={cn(buttonVariants(), "hidden min-h-11 sm:inline-flex")}
            >
              {cta.create.label}
            </Link>
          )}
          <button
            type="button"
            ref={toggle}
            aria-expanded={open}
            aria-controls="secciones"
            aria-label={open ? "Cerrar menú" : "Abrir menú"}
            className="grid size-11 place-items-center lg:hidden"
            onClick={() => setOpen(!open)}
          >
            {open ? <X aria-hidden /> : <Menu aria-hidden />}
          </button>
        </div>
      </div>
      <div
        id="secciones"
        hidden={!open}
        className="absolute inset-x-0 top-full max-h-[70dvh] overflow-y-auto border-y bg-background lg:hidden"
      >
        <div className={`${styles.wrap} divide-y py-3`}>
          {navLinks}
          {signupOpen && (
            <Link
              href={cta.create.href}
              className="flex min-h-11 items-center font-semibold text-primary sm:hidden"
            >
              {cta.create.label}
            </Link>
          )}
        </div>
      </div>
    </nav>
  )
}
