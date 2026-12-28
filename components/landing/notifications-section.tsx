import {
  budgetAlertMessage,
  dueSoonMessage,
  newMovementsMessage,
} from "@/arch/v1/application/notification-use-cases/notification-rules"
import { categories, purchase, recurring } from "./landing-data"
import styles from "./landing.module.css"
import { NotificationPhone, type PhoneNotice } from "./notification-phone"

const TODAY = new Date("2026-11-18T00:00:00.000Z")
const TOMORROW = new Date("2026-11-19T00:00:00.000Z")

function exampleNotices(): PhoneNotice[] {
  const food = categories.find((c) => c.name === "Comida")!
  const netflix = recurring.find((r) => r.label === "Netflix")!
  const messages = [
    [
      dueSoonMessage(
        [{ description: netflix.label, amount: netflix.amount, currency: "CLP", dueDate: TOMORROW, kind: "recurring" }],
        TODAY
      ),
      "9:00",
    ],
    [budgetAlertMessage({ id: "comida", name: food.name }, 0, food.used, food.limit, [75]), "14:10"],
    [
      newMovementsMessage([
        {
          description: purchase.description,
          amount: purchase.amount,
          currency: "CLP",
          direction: "debit",
          category: purchase.categoryName,
        },
      ]),
      "ahora",
    ],
  ] as const
  return messages.flatMap(([message, when]) =>
    message ? [{ title: message.title, body: message.body, when }] : []
  )
}

const KINDS = [
  ["Cada compra", "Apenas tu banco avisa, sabes cuánto fue y en qué categoría quedó."],
  ["Tus topes", "Te avisa cuando una categoría se acerca a su tope, con lo que te queda."],
  ["Lo que vence", "Un recordatorio antes de que se cobre una suscripción o una cuota."],
] as const

export function NotificationsSection() {
  return (
    <section id="avisos" className="bg-secondary">
      <div className={`${styles.wrap} grid grid-cols-1 items-center gap-12 py-16 md:grid-cols-2 md:gap-8 lg:gap-20 lg:py-28`}>
        <div className="min-w-0">
          <h2 className={styles.title}>Te avisa antes de que te pases</h2>
          <dl className="mt-8 grid gap-6">
            {KINDS.map(([name, text]) => (
              <div key={name} className="max-w-md">
                <dt className="text-xl font-semibold tracking-tight">{name}</dt>
                <dd className="mt-1 text-title text-pretty text-ink-2">{text}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-8 max-w-md text-pretty text-ink-2">
            Funciona en Android, Windows y iPhone con iOS 16.4 o posterior, con la app en la pantalla de inicio.
          </p>
        </div>
        <NotificationPhone notices={exampleNotices()} />
      </div>
    </section>
  )
}
