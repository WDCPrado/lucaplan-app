"use client"

import Link from "next/link"
import { useState } from "react"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { ScrollArea } from "@/components/ui/scroll-area"
import { LEGAL, type LegalKey } from "./legal-content"
import { GitHubIcon, LinkedInIcon } from "./brand-icons"
import { LogoMark } from "@/components/logo-mark"
import styles from "./landing.module.css"
import { cta, GITHUB_URL, LINKEDIN_URL } from "./landing-data"

const product = [
  ["#plan", "El plan del mes"],
  ["#ia", "Categorización con IA"],
  ["#conciliacion", "Conciliar cartola"],
  ["#compromisos", "Recurrentes y cuotas"],
  ["#tarjetas", "Cuentas y tarjetas"],
  ["#empieza", "Cómo empiezas"],
  ["#conecta", "Conexión por correo"],
  ["#open-source", "Código abierto"],
  ["#preguntas", "Preguntas frecuentes"],
] as const

const linkClass =
  "inline-flex min-h-11 items-center text-left transition-colors duration-150 hover:text-primary"

export function LandingFooter() {
  const [legal, setLegal] = useState<LegalKey | null>(null)
  return (
    <footer className="bg-secondary">
      <div
        className={`${styles.wrap} pt-14 pb-[max(2rem,env(safe-area-inset-bottom))]`}
      >
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
          <div className="max-w-xs">
            <p className="flex items-center gap-2.5 text-3xl font-semibold tracking-tight">
              <LogoMark />
              Luca Plan
            </p>
            <p className="mt-4 text-callout text-ink-2">
              Finanzas personales, un mes a la vez. Hecho en Chile, con licencia
              MIT.
            </p>
          </div>

          <nav aria-label="Producto" className="text-callout">
            <p className="font-semibold">Producto</p>
            <ul className="mt-2 text-ink-2">
              {product.map(([href, label]) => (
                <li key={href}>
                  <a href={href} className={linkClass}>
                    {label}
                  </a>
                </li>
              ))}
              <li>
                <Link href={cta.enter.href} className={linkClass}>
                  {cta.enter.label}
                </Link>
              </li>
            </ul>
          </nav>

          <nav aria-label="Legal" className="text-callout">
            <p className="font-semibold">Legal</p>
            <ul className="mt-2 text-ink-2">
              <li>
                <button
                  type="button"
                  onClick={() => setLegal("terminos")}
                  className={linkClass}
                >
                  Términos y Condiciones
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => setLegal("privacidad")}
                  className={linkClass}
                >
                  Política de Privacidad
                </button>
              </li>
            </ul>
          </nav>

          <div className="text-callout">
            <p className="font-semibold">Seguridad</p>
            <p className="mt-3 max-w-xs text-ink-2">
              El acceso al correo es de solo lectura y puedes revocarlo.
              Luca Plan nunca recibe tus claves bancarias ni puede mover tu dinero.
            </p>
          </div>
        </div>

        <p className="mt-12 max-w-3xl text-caption text-ink-2">
          Luca Plan es un servicio independiente. No está afiliado, patrocinado
          ni respaldado por las instituciones financieras ni los proveedores de
          correo mencionados; todas las marcas pertenecen a sus respectivos
          titulares.
        </p>

        <div className="mt-6 flex flex-col gap-3 border-t pt-6 text-caption text-ink-2 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © 2026 Luca Plan. Open source, hecho por{" "}
            <a
              href={LINKEDIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 transition-colors hover:text-primary"
            >
              Welliton da Costa Prado
            </a>
            .
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <p>
              Privacidad conforme a la Ley 19.628 y preparada para la Ley 21.719
              (Chile).
            </p>
            <div className="-ml-3 flex items-center sm:ml-0">
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Luca Plan en GitHub"
                className="grid size-11 place-items-center transition-colors hover:text-primary"
              >
                <GitHubIcon />
              </a>
              <a
                href={LINKEDIN_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Welliton da Costa Prado en LinkedIn"
                className="grid size-11 place-items-center transition-colors hover:text-primary"
              >
                <LinkedInIcon />
              </a>
            </div>
          </div>
        </div>
      </div>

      {legal && (
        <ResponsiveModal
          open
          onOpenChange={(o) => !o && setLegal(null)}
          title={LEGAL[legal].title}
        >
          <ScrollArea className="max-h-[62dvh]">
            <div>{LEGAL[legal].body}</div>
          </ScrollArea>
        </ResponsiveModal>
      )}
    </footer>
  )
}
