import { SCAN_LOOKBACK_MONTHS } from "@/lib/onboarding-schemas"
import styles from "./landing.module.css"

export function Steps({ signupOpen }: { signupOpen: boolean }) {
  const steps = [
    signupOpen
      ? {
          title: "Crea tu cuenta",
          body: "Entra con el código de seis dígitos que te llega por correo.",
        }
      : {
          title: "Instala Luca Plan",
          body: (
            <>
              El registro está cerrado. Si aún no tienes cuenta, puedes{" "}
              <a
                href="#open-source"
                className="font-medium text-primary underline underline-offset-4"
              >
                instalar tu propia instancia
              </a>{" "}
              y entrar con un código por correo.
            </>
          ),
        },
    {
      title: "Elige tus categorías",
      body: "Cuenta dónde compras, cómo te mueves o qué pagas cada mes. La IA propone categorías y tú las ajustas.",
    },
    {
      title: "Conecta Outlook",
      body: `Si conectas tu correo, Luca Plan importa los avisos del banco de los últimos ${SCAN_LOOKBACK_MONTHS} meses. Puedes saltarte este paso.`,
    },
    {
      title: "Define tus ingresos",
      body: "Revisa los movimientos importados e indica cuánto recibes. Con eso puedes fijar los topes de tu primer mes.",
    },
  ]

  return (
    <section id="empieza" className="bg-secondary">
      <div className={`${styles.wrap} py-16 lg:py-28`}>
        <h2 data-story className={styles.title}>
          Tu primer mes en Luca Plan
        </h2>
        <ol className="mt-10 divide-y border-y lg:mt-16">
          {steps.map(({ title, body }, index) => (
            <li
              key={title}
              data-story
              className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 py-6 md:grid-cols-[8%_37%_1fr] md:items-baseline md:py-9"
            >
              <span
                aria-hidden
                className="row-span-2 font-mono text-primary md:row-span-1"
              >
                0{index + 1}
              </span>
              <h3 className="text-xl font-medium tracking-tight lg:text-3xl">
                {title}
              </h3>
              <p className="max-w-lg leading-relaxed text-pretty text-ink-2">
                {body}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
