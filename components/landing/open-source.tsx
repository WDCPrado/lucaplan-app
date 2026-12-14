import { ArrowUpRight } from "lucide-react"
import { GitHubIcon } from "./brand-icons"
import { CopyButton } from "./copy-button"
import { GITHUB_URL } from "./landing-data"
import styles from "./landing.module.css"

const COMMANDS = [
  `git clone ${GITHUB_URL}.git`,
  "cd lucaplan-app",
  "pnpm install",
  "cp .env.example .env",
  "pnpm setup:db",
  "pnpm dev",
]

export function OpenSource() {
  return (
    <section
      id="open-source"
      className="bg-secondary text-foreground"
    >
      <div className={`${styles.wrap} ${styles.spread} py-16 lg:py-28`}>
        <div data-story>
          <h2 className={styles.title}>Código abierto</h2>
          <p className="mt-5 max-w-md text-title leading-relaxed text-pretty text-ink-2">
            Puedes revisar el código e instalar Luca Plan en tu servidor con licencia MIT.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 font-medium text-primary">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4 hover:no-underline"
            >
              <GitHubIcon /> Ver en GitHub
            </a>
            <a
              href={`${GITHUB_URL}/blob/HEAD/docs/self-hosting.md`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4 hover:no-underline"
            >
              Guía de instalación{" "}
              <ArrowUpRight aria-hidden className="size-4" />
            </a>
          </div>
        </div>
        <div data-story>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-title font-medium">Prueba local</h3>
            <CopyButton text={COMMANDS.join("\n")} />
          </div>
          <pre className="mt-2 font-mono text-callout leading-7 wrap-anywhere whitespace-pre-wrap">
            <code>{COMMANDS.join("\n")}</code>
          </pre>
          <p className="mt-5 text-callout leading-relaxed text-pretty text-ink-2">
            Necesitas Node 24, pnpm y Docker.{" "}
            <strong className="text-foreground">El comando setup:db borra y recrea la base local.</strong>{" "}
            Abre localhost:3005 y entra con demo@lucaplan.cl y el código 000000.
          </p>
        </div>
      </div>
    </section>
  )
}
