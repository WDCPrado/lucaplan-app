import { Plus } from "lucide-react"
import { COMING_SOON_BANKS } from "@/lib/coming-soon-banks"
import { BrandBars } from "@/components/brand-bars"
import { LandingCtas } from "./landing-ctas"
import styles from "./landing.module.css"

const list = (items: readonly string[]) =>
  new Intl.ListFormat("es", { type: "conjunction" }).format(items)

const faqs = [
  {
    q: "¿Luca Plan necesita las claves de mi banco?",
    a: "No, nunca. Se conecta a tu correo, no a tu banco: lee los avisos que el banco ya te envía, con un permiso de solo lectura que puedes revocar cuando quieras.",
  },
  {
    q: "¿Qué bancos y correos funcionan?",
    a: `Hoy, Banco de Chile, Banco BICE y MACHBANK (solo débito), con los avisos llegando a un buzón de Gmail u Outlook. Un mismo correo puede alimentar varios bancos. Próximamente: ${list(COMING_SOON_BANKS)}.`,
  },
  {
    q: "¿Lee todo mi correo?",
    a: "El permiso de lectura abarca tu buzón. Al sincronizar, Outlook puede enviar a Luca Plan el contenido de otros mensajes antes de que se filtre el remitente. Solo se importan avisos de los bancos conectados. No se guarda el cuerpo de los correos.",
  },
  {
    q: "¿Qué pasa con las suscripciones y las compras en cuotas?",
    a: "En Recurrentes ves las suscripciones y las cuotas del mes. Los cobros pendientes cuentan como comprometidos y ya están descontados de lo que puedes gastar.",
  },
  {
    q: "¿Los saldos son exactos?",
    a: "Son estimaciones a partir del último saldo confirmado y de los avisos recibidos. Puedes conciliar la cartola de tu cuenta corriente o tarjeta conectada para revisar diferencias.",
  },
  {
    q: "¿Puedo desconectarme cuando quiera?",
    a: "Sí. Al desconectar un banco dejamos de leer sus avisos y ocultamos sus cuentas; tus movimientos se conservan. Para borrar tu cuenta y todos tus datos, pídelo en Perfil: se borran a los 30 días y hasta entonces puedes cancelar. Si usas ese correo para otros bancos, la conexión sigue activa. El acceso se elimina al desconectar el buzón o su último banco. También puedes revocar el permiso en Google o Microsoft.",
  },
  {
    q: "¿Puedo instalarlo en mi propio servidor?",
    a: "Sí. Es open source con licencia MIT y el repositorio trae la guía para correrlo con Docker Compose.",
  },
] as const

export function Faq({ signupOpen }: { signupOpen: boolean }) {
  return (
    <>
    <div className={styles.wrap}>
      <section id="preguntas" className={`${styles.spread} py-16 lg:py-28`}>
        <h2 data-story className={styles.title}>
          Preguntas frecuentes
        </h2>
        <div className="divide-y border-y">
          {faqs.map(({ q, a }) => (
            <details key={q} className="group">
              <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-5 py-5 text-title font-medium hover:text-primary [&::-webkit-details-marker]:hidden">
                {q}
                <Plus
                  aria-hidden
                  className="size-5 shrink-0 text-primary group-open:rotate-45"
                />
              </summary>
              <p className="max-w-prose pb-6 leading-relaxed text-pretty text-ink-2">
                {a}
              </p>
            </details>
          ))}
        </div>
      </section>
    </div>
      <section className="cobalt relative overflow-hidden bg-background text-foreground">
        <div className={`${styles.wrap} relative z-1 pt-16 pb-60 sm:py-24 lg:py-32`}>
          <h2 className={`${styles.title} max-w-[9ch]`}>
            {signupOpen ? "Arma tu primer plan" : "Revisa tu plan"}
          </h2>
          <div className="mt-8">
            <LandingCtas signupOpen={signupOpen} />
          </div>
        </div>
        <BrandBars className="absolute right-16 bottom-0 h-44 w-56 sm:right-[14%] sm:h-[88%] sm:w-[30%]" />
      </section>
    </>
  )
}
