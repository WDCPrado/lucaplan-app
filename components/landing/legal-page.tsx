import Link from "next/link"
import { LogoMark } from "@/components/logo-mark"
import { LEGAL, type LegalKey } from "./legal-content"
import styles from "./landing.module.css"

// Google pide una dirección pública para estos textos en la pantalla de permiso de Gmail.
export function LegalPage({ doc }: { doc: LegalKey }) {
  return (
    <div
      className={`${styles.page} min-h-dvh px-4 pt-[env(safe-area-inset-top)] pb-[max(3rem,env(safe-area-inset-bottom))]`}
    >
      <header className="mx-auto flex min-h-16 max-w-3xl items-center">
        <Link
          href="/"
          className="flex min-h-11 items-center gap-2 text-title font-semibold tracking-tight"
        >
          <LogoMark />
          Luca Plan
        </Link>
      </header>
      <main className="mx-auto max-w-3xl pt-6">
        <h1 className="mb-6 text-screen-title font-semibold text-balance">
          {LEGAL[doc].title}
        </h1>
        {LEGAL[doc].body}
      </main>
    </div>
  )
}
