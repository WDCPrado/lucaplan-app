import { redirect } from "next/navigation"
import { connection } from "next/server"
import { isSignupOpen } from "@/arch/v1/infrastructure/auth/login-code"
import { isInstallationEmpty } from "@/arch/v1/infrastructure/database/prisma/setup-deps"
import { AccountsSection } from "@/components/landing/accounts-section"
import { ConnectSection } from "@/components/landing/connect-section"
import { Faq } from "@/components/landing/faq"
import { Hero } from "@/components/landing/hero"
import { LandingFooter } from "@/components/landing/landing-footer"
import { LandingNav } from "@/components/landing/landing-nav"
import { OpenSource } from "@/components/landing/open-source"
import { PlanSection } from "@/components/landing/plan-section"
import { RevealObserver } from "@/components/landing/reveal-observer"
import { Steps } from "@/components/landing/steps"

import styles from "@/components/landing/landing.module.css"

export default async function Home() {
  // SIGNUP_OPEN se lee en cada pedido, no queda congelado en el build.
  await connection()
  // Sin ninguna cuenta, lo primero es la instalación inicial. Si la base no responde, se trata como
  // «no vacía»: la landing no cae por esta consulta.
  if (await isInstallationEmpty().catch(() => false)) redirect("/setup")
  const signupOpen = isSignupOpen()
  return (
    <div className={styles.page}>
      <RevealObserver />
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:bg-background focus:p-3"
        href="#contenido"
      >
        Saltar al contenido
      </a>
      <LandingNav signupOpen={signupOpen} />
      <main id="contenido">
        <Hero signupOpen={signupOpen} />
        <PlanSection />
        <AccountsSection />
        <Steps signupOpen={signupOpen} />
        <ConnectSection />
        <OpenSource />
        <Faq signupOpen={signupOpen} />
      </main>
      <LandingFooter />
    </div>
  )
}
