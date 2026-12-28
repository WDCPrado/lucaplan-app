import { CopyButton } from "./copy-button"
import { AgentChat } from "./agent-chat"
import { GITHUB_URL } from "./landing-data"
import styles from "./landing.module.css"

const PLUGIN_DOCS_URL = `${GITHUB_URL}/blob/HEAD/docs/plugin-luca-plan.md`

export function AgentSection({ origin }: { origin: string }) {
  const url = `${origin}/api/mcp`
  const paths = [
    {
      name: "Claude",
      step: "Ajustes, Conectores, Agregar conector personalizado. Pega esta dirección.",
      copy: url,
    },
    {
      name: "ChatGPT",
      step: "En modo desarrollador, agrega un servidor MCP con esta dirección y OAuth. Instálalo y elígelo con @ en el chat.",
      copy: url,
    },
    {
      name: "Claude Code",
      step: "Agrégalo desde la terminal.",
      copy: `claude mcp add --transport http luca-plan ${url}`,
    },
  ]
  return (
    <section id="asistente" className="bg-hero">
      <div className={`${styles.wrap} py-16 lg:py-28`}>
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1.15fr] lg:gap-20">
          <div className="cobalt text-foreground">
            <h2 className={styles.title}>Conecta tu agente y pregúntale por tu plata</h2>
            <p className={styles.lead}>
              Luca Plan se conecta por MCP a Claude, ChatGPT y otros asistentes.
              Consultan tu plan y hacen cambios por ti, con tu
              autorización, que puedes quitar cuando quieras.
            </p>
          </div>
          <AgentChat />
        </div>
        <div className="cobalt text-foreground">
        <h3 className="mt-16 text-title font-semibold lg:mt-24">Cómo se conecta</h3>
        <ul className="mt-4 grid gap-4 md:grid-cols-3">
          {paths.map((path) => (
            <li key={path.name} className="flex min-w-0 flex-col rounded-xl bg-secondary p-5">
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-title font-semibold">{path.name}</h4>
                <CopyButton text={path.copy} />
              </div>
              <p className="mt-1 text-pretty text-ink-2">{path.step}</p>
              <code className="mt-auto block pt-4 font-mono text-callout wrap-anywhere">{path.copy}</code>
            </li>
          ))}
        </ul>
        <a
          href={PLUGIN_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 inline-flex min-h-11 items-center font-semibold underline underline-offset-4 hover:no-underline"
        >
          Ver todo lo que puede hacer tu asistente
        </a>
        </div>
      </div>
    </section>
  )
}
