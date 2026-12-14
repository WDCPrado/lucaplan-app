import { ArrowUpRight, Plus } from "lucide-react"
import styles from "./landing.module.css"
import { newMovementsMessage } from "@/arch/v1/application/notification-use-cases/notification-rules"
import { BANK_EMAIL_REGISTRY } from "@/arch/v1/application/finance-use-cases/bank-email-registry"
import { COMING_SOON_BANKS } from "@/lib/coming-soon-banks"
import { CopyButton } from "./copy-button"
import { GITHUB_URL, purchase } from "./landing-data"

// Los bancos con adaptador salen del registro que usa la importación (componente de servidor: los
// parsers no viajan al cliente); los que vienen después, de la misma lista que muestra la app.
const BANK_DETAIL: Record<string, string> = {
  machbank: "Solo débito",
}
const connectedBanks = BANK_EMAIL_REGISTRY.map((b) => ({
  name: b.name,
  note: BANK_DETAIL[b.key] ?? "Cuentas y tarjetas",
}))

// Cómo se conecta cada asistente al servidor MCP de tu instancia (docs/plugin-luca-plan.md).
const MCP_URL = "https://<tu-dominio>/api/mcp"
const PLUGIN_DOCS_URL = `${GITHUB_URL}/blob/HEAD/docs/plugin-luca-plan.md`
const MCP_PATHS = [
  {
    name: "Claude (web y Desktop)",
    step: "Ajustes → Conectores → Agregar conector personalizado, con esta URL.",
    copy: MCP_URL,
  },
  {
    name: "ChatGPT",
    step: "En modo desarrollador, Add custom MCP server con esta URL y autenticación OAuth.",
    copy: MCP_URL,
  },
  {
    name: "Claude Code",
    step: "Agrégalo desde la terminal.",
    copy: `claude mcp add --transport http luca-plan ${MCP_URL}`,
  },
] as const

export function ConnectSection() {
  // El texto del aviso sale de la misma regla que arma los push reales.
  const push = newMovementsMessage([
    {
      description: purchase.description,
      amount: purchase.amount,
      currency: "CLP",
      direction: "debit",
      category: purchase.categoryName,
    },
  ])
  return (
    <section id="conecta" className={`${styles.wrap} py-16 lg:py-28`}>
      <div className={styles.spread}>
        <div data-story>
          <h2 className={styles.title}>Conexión de solo lectura</h2>
          <p className={styles.lead}>
            Una sola cuenta de Outlook puede recibir avisos de varios bancos.
            El permiso cubre el buzón completo. Luca Plan filtra por remitente,
            importa los avisos bancarios y descarta el cuerpo de los correos.
          </p>
          <p className="mt-4 max-w-lg leading-relaxed text-pretty text-ink-2">
            Puedes revocar el permiso cuando quieras. Luca Plan no puede enviar
            ni borrar correos, ni mover tu plata.
          </p>
        </div>
        <div data-story>
          <h3 className="text-title font-medium">Bancos disponibles</h3>
          <ul className="mt-4 divide-y border-y">
            {connectedBanks.map(({ name, note }) => (
              <li
                key={name}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-4"
              >
                <span className="text-xl font-medium tracking-tight">
                  {name}
                </span>
                <span className="text-callout text-ink-2">{note}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-pretty text-ink-2">
            Próximamente podrás conectar{" "}
            {new Intl.ListFormat("es").format(COMING_SOON_BANKS)}. También
            llegará el soporte para Gmail.
          </p>
        </div>
      </div>

      <div
        data-story
        className={`${styles.spread} mt-14 border-t pt-10 lg:mt-20`}
      >
        <div>
          <h3 className={styles.subtitle}>Avisos en tu dispositivo</h3>
          <p className="mt-4 leading-relaxed text-pretty text-ink-2">
            Activa las notificaciones para movimientos, límites de gasto y pagos
            por vencer en Android, Windows o iOS 16.4+ con la app en inicio.
          </p>
        </div>
        <div className="border-l-2 border-primary py-1 pl-5">
          <p className={styles.caption}>Ejemplo de notificación</p>
          <p className="mt-2 text-title font-medium">{push?.title}</p>
          <p className="mt-1 text-ink-2">{push?.body}</p>
        </div>
      </div>

      <details className="group mt-12 border-y lg:mt-20">
        <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 py-5 text-title font-medium hover:text-primary [&::-webkit-details-marker]:hidden">
          Conecta tu asistente con MCP
          <Plus aria-hidden className="size-5 shrink-0 group-open:rotate-45" />
        </summary>
        <div className={`${styles.spread} pt-4 pb-10`}>
          <div>
            <p className="text-pretty text-ink-2">
              Consulta y administra tu plan desde tu asistente. Usa el dominio
              de tu instalación, entra en Luca Plan y elige los permisos. Puedes
              revocarlos cuando quieras.
            </p>
            <a
              href={PLUGIN_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex min-h-11 items-center gap-2 font-medium text-primary underline-offset-4 hover:underline"
            >
              Guía del plugin <ArrowUpRight aria-hidden className="size-4" />
            </a>
          </div>
          <ul className="space-y-6">
            {MCP_PATHS.map((p) => (
              <li key={p.name}>
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <h4 className="font-semibold">{p.name}</h4>
                  <CopyButton text={p.copy} />
                </div>
                <p className="text-pretty text-ink-2">{p.step}</p>
                <code className="mt-2 block font-mono text-callout wrap-anywhere">
                  {p.copy}
                </code>
              </li>
            ))}
          </ul>
        </div>
      </details>
    </section>
  )
}
