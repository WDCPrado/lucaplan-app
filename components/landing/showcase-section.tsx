"use client"

import { useState } from "react"
import { AccountActivity } from "@/components/finance/account-activity"
import { AccountCard } from "@/components/finance/account-card"
import { AccountWallet } from "@/components/finance/account-wallet"
import { InstallmentBar, ListRow, ProgressBar } from "@/components/finance/blocks"
import { DayBars } from "@/components/finance/day-bars"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { formatCLP } from "@/lib/finance-format"
import { monthBars } from "@/lib/month-bars"
import {
  accounts,
  cardTransactions,
  categories,
  installments,
  pace,
  plan,
  recurring,
} from "./landing-data"
import styles from "./landing.module.css"
import { StatementExample } from "./month-story"
import { Phone, PhoneFigure } from "./phone"

const DAYS_LEFT = pace.daysLeft + 1

const FEATURES = [
  {
    id: "mes",
    name: "Tu mes",
    title: "Sabes cuánto puedes gastar hoy",
    body: "Cada barra es un día. La línea es tu ritmo: si la pasas, lo ves al tiro y lo que queda se reparte de nuevo.",
  },
  {
    id: "categorias",
    name: "Categorías",
    title: "Un tope para cada cosa",
    body: "Pones cuánto quieres gastar en supermercado, comida o transporte, y ves lo que queda en cada una.",
  },
  {
    id: "pagos",
    name: "Pagos que vienen",
    title: "Las cuotas y suscripciones ya están descontadas",
    body: "Arriendo, Netflix o la cuota del teléfono se reservan antes de que se cobren, para que no te sorprendan.",
  },
  {
    id: "tarjetas",
    name: "Tarjetas",
    title: "Todas tus tarjetas en una billetera",
    body: "El cupo en pesos y en dólares, por separado. Abre una tarjeta y mira en qué se fue.",
  },
  {
    id: "cartola",
    name: "Cartola",
    title: "Revisa que no falte nada",
    body: "Compara la cartola con tus movimientos. Te muestra las diferencias y tú decides qué corregir.",
  },
] as const

type FeatureId = (typeof FEATURES)[number]["id"]

function MonthScreen() {
  const [day, setDay] = useState(pace.lastIndex)
  const [preview, setPreview] = useState<number | null>(null)
  const index = preview ?? day
  const { bars, top, pace: daily, allowance } = monthBars({
    daily: pace.spend,
    budget: pace.limit,
    available: plan.spendable.amount,
    lastIndex: pace.lastIndex,
    daysLeft: DAYS_LEFT,
  })
  return (
    <Phone
      header={
        <>
          <PhoneFigure label="Te quedan" amount={formatCLP(plan.spendable.amount)} note={`para gastar en ${DAYS_LEFT} días`} />
          <div className="mt-4">
            <DayBars
              days={pace.days}
              bars={bars}
              top={top}
              pace={daily}
              index={index}
              lastIndex={pace.lastIndex}
              tip={`${index === pace.lastIndex ? "Hoy" : `${index + 1} nov`}: ${formatCLP(pace.spend[index])}`}
              label="Día del mes de ejemplo"
              onPreview={setPreview}
              onSelect={setDay}
            />
          </div>
        </>
      }
    >
      <dl>
        {(
          [
            ["Puedes gastar por día", allowance],
            ["Gastado", plan.spent],
            ["Comprometido", plan.committed],
            ["Tope", plan.limit],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex min-h-11 items-center justify-between gap-4">
            <dt className="text-ink-2">{label}</dt>
            <dd className="font-semibold">{formatCLP(value)}</dd>
          </div>
        ))}
      </dl>
    </Phone>
  )
}

function CategoriesScreen() {
  return (
    <Phone header={<PhoneFigure label="Repartiste" amount={formatCLP(plan.limit)} note={`de ${formatCLP(plan.income)} de ingresos`} />}>
      <ul>
        {categories.map((c) => (
          <li key={c.name} className="py-2.5">
            <div className="mb-2 flex justify-between gap-3">
              <span className="font-semibold">{c.name}</span>
              <span className="whitespace-nowrap text-ink-2">quedan {formatCLP(c.limit - c.used - c.committed)}</span>
            </div>
            <ProgressBar spending value={c.used} committed={c.committed} max={c.limit} label={`Gastado de ${c.name}`} />
          </li>
        ))}
      </ul>
    </Phone>
  )
}

function PaymentsScreen() {
  return (
    <Phone header={<PhoneFigure label="Por cobrar" amount={formatCLP(plan.committed)} note="Ya está descontado de lo que te queda" />}>
      {recurring.map((r) => (
        <ListRow
          key={r.label}
          title={r.label}
          meta={r.meta}
          value={formatCLP(r.amount)}
          valueNote={r.paid ? <span className="text-success">{r.note}</span> : r.note}
        />
      ))}
      {installments.map((p) => (
        <div key={p.label} className="pb-2">
          <ListRow
            title={p.label}
            meta={p.meta}
            value={formatCLP(p.monthly)}
            valueNote={p.paid ? <span className="text-success">Pagada</span> : `faltan ${formatCLP(p.outstanding)}`}
          />
          <InstallmentBar paid={p.paidCount} due={p.paid ? 0 : 1} total={p.total} label={`Cuotas pagadas de ${p.label}`} />
        </div>
      ))}
    </Phone>
  )
}

function CardsScreen() {
  const [openId, setOpenId] = useState<string | null>(null)
  const account = accounts.find((a) => a.id === openId)
  return (
    <Phone header={<PhoneFigure label="Tus cuentas" amount={String(accounts.length)} note="Toca una tarjeta para abrirla" />}>
      <AccountWallet accounts={accounts} onOpen={setOpenId} />
      {account && (
        <ResponsiveModal open onOpenChange={(open) => !open && setOpenId(null)} title={`${account.bankName} de ejemplo`}>
          <div className="flex flex-col gap-6">
            <AccountCard account={account} />
            <AccountActivity
              accountId={account.id}
              transactions={cardTransactions}
              periodName="noviembre"
            />
          </div>
        </ResponsiveModal>
      )}
    </Phone>
  )
}

function StatementScreen() {
  return (
    <Phone header={<PhoneFigure label="Cartola" amount="Noviembre" />}>
      <StatementExample />
    </Phone>
  )
}

const SCREENS: Record<FeatureId, () => React.ReactNode> = {
  mes: MonthScreen,
  categorias: CategoriesScreen,
  pagos: PaymentsScreen,
  tarjetas: CardsScreen,
  cartola: StatementScreen,
}

export function ShowcaseSection() {
  const [active, setActive] = useState<FeatureId>("mes")
  const feature = FEATURES.find((f) => f.id === active)!
  const Screen = SCREENS[active]
  return (
    <section id="plan" className="bg-secondary">
      <div className={`${styles.wrap} py-16 lg:py-28`}>
        <h2 className={`${styles.title} max-w-3xl`}>Mira la app por dentro</h2>
        <p className={styles.lead}>Es un mes de ejemplo. Toca las barras, las tarjetas y la cartola.</p>
        <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1fr)_21rem] lg:mt-14 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-20">
          <div className="min-w-0">
            <div
              role="group"
              aria-label="Partes de la app"
              className="flex flex-wrap gap-2 md:flex-col md:gap-1"
            >
              {FEATURES.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={f.id === active}
                  onClick={() => setActive(f.id)}
                  className="press min-h-11 rounded-lg bg-surface-3 px-3.5 text-left font-semibold whitespace-nowrap text-ink-2 hover:text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground md:min-h-13 md:w-fit md:bg-transparent md:px-4 md:text-xl lg:min-h-16 lg:w-fit lg:px-5 lg:font-heading lg:text-[2rem] lg:tracking-[-0.03em]"
                >
                  {f.name}
                </button>
              ))}
            </div>
            <div aria-live="polite" className="mt-6 max-w-lg lg:mt-10 lg:min-h-36">
              <h3 className="text-xl font-semibold tracking-tight lg:text-2xl">{feature.title}</h3>
              <p className="mt-2 text-title leading-relaxed text-pretty text-ink-2">{feature.body}</p>
            </div>
          </div>
          <div key={active} className="landing-screen min-w-0 [&>div]:min-h-[41rem]">
            <Screen />
          </div>
        </div>
      </div>
    </section>
  )
}
