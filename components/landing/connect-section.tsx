import styles from "./landing.module.css"
import { BANK_EMAIL_REGISTRY } from "@/arch/v1/application/finance-use-cases/bank-email-registry"
import { COMING_SOON_BANKS } from "@/lib/coming-soon-banks"

// Los bancos con adaptador salen del registro que usa la importación (componente de servidor: los
// parsers no viajan al cliente); los que vienen después, de la misma lista que muestra la app.
const BANK_DETAIL: Record<string, string> = {
  machbank: "Solo débito",
}
const connectedBanks = BANK_EMAIL_REGISTRY.map((b) => ({
  name: b.name,
  note: BANK_DETAIL[b.key] ?? "Cuentas y tarjetas",
}))

export function ConnectSection() {
  return (
    <section id="conecta" className={`${styles.wrap} py-16 lg:py-28`}>
      <div className={styles.spread}>
        <div data-story>
          <h2 className={styles.title}>Conexión de solo lectura</h2>
          <p className={styles.lead}>
            Puedes recibir avisos de varios bancos en Gmail u Outlook.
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
          <ul className="mt-3 grid gap-1">
            {connectedBanks.map(({ name, note }) => (
              <li
                key={name}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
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
            {new Intl.ListFormat("es").format(COMING_SOON_BANKS)}.
          </p>
        </div>
      </div>
    </section>
  )
}
