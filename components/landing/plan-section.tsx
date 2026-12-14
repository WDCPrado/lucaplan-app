"use client"

import { useState } from "react"
import { ListRow, ProgressBar } from "@/components/finance/blocks"
import { SpendPaceChart } from "@/components/finance/spend-pace-chart"
import { Segmented } from "@/components/finance/segmented"
import { formatCLP } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import {
  categories,
  creditCategories,
  installments,
  pace,
  plan,
  recurring,
} from "./landing-data"
import { AiSection } from "./ai-section"
import { RecurringExample, StatementExample } from "./month-story"
import styles from "./landing.module.css"

type Mode = "debit" | "credit"
type Cat = (typeof categories)[number] | (typeof creditCategories)[number]

const PERIOD: Record<Mode, string> = {
  debit: "Mes calendario: 1 al 30 de noviembre",
  credit: "Ciclo de tarjeta: 26 de octubre al 25 de noviembre",
}

function CategoryRow({ c }: { c: Cat }) {
  const free = c.limit - c.used - c.committed
  const over = c.used > c.limit
  return (
    <li className="flex min-h-14 items-center gap-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-semibold">{c.name}</span>
          <span
            className={cn(
              "text-callout whitespace-nowrap",
              over
                ? "text-destructive"
                : free <= 0
                  ? "text-warning"
                  : "text-ink-2"
            )}
          >
            {over ? (
              <>
                <span className="font-semibold">
                  {formatCLP(c.used - c.limit)}
                </span>{" "}
                sobre el tope
              </>
            ) : (
              <>
                quedan{" "}
                <span className="font-semibold">
                  {formatCLP(Math.max(0, free))}
                </span>
              </>
            )}
          </span>
        </div>
        <ProgressBar
          spending
          value={c.used}
          committed={c.committed}
          max={c.limit}
          label={`Gastado de ${c.name}`}
        />
      </div>
    </li>
  )
}

function MonthSummary() {
  return (
    <div className={styles.summary}>
      <p className="text-title font-medium">Disponible para gastar</p>
      <p className="mt-2 text-[clamp(3.25rem,8vw,6.5rem)] leading-none font-semibold tracking-[-0.065em] whitespace-nowrap text-primary">
        {formatCLP(plan.spendable.amount)}
      </p>
      <p className="mt-3 text-ink-2">
        Quedan {pace.daysLeft} días para cerrar el mes.
      </p>
      <dl className="mt-7 divide-y border-y">
        {(
          [
            ["Ingresos", plan.income],
            ["Tope del plan", plan.limit],
            ["Gastado", plan.spent],
            ["Comprometido", plan.committed],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-2">
            <dt className="text-ink-2">{label}</dt>
            <dd className="font-medium">{formatCLP(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-7">
        <p className="text-callout text-ink-2">Ritmo de gasto</p>
        <SpendPaceChart
          days={pace.days}
          spend={pace.spend}
          limit={pace.limit}
          income={plan.income}
          lastIndex={pace.lastIndex}
          current
        />
      </div>
    </div>
  )
}

function CategoryExample() {
  const [mode, setMode] = useState<Mode>("debit")
  const list = mode === "debit" ? categories : creditCategories
  return (
    <div data-story>
      <h3 className={styles.subtitle}>Topes por categoría</h3>
      <p className="mt-4 text-pretty text-ink-2">
        Débito sigue el mes calendario y crédito sigue el ciclo de tu tarjeta.
        Cada plan hereda sus topes al comenzar el siguiente período.
      </p>
      <Segmented
        className="mt-6 min-h-13"
        value={mode}
        onChange={setMode}
        label="Modo del período"
        options={[
          { value: "debit", label: "Débito" },
          { value: "credit", label: "Crédito" },
        ]}
      />
      <p aria-live="polite" className="mt-3 text-callout text-ink-2">
        {PERIOD[mode]}
      </p>
      <ul className="mt-4">
        {list.map((c) => (
          <CategoryRow key={c.name} c={c} />
        ))}
      </ul>
    </div>
  )
}

function Commitments() {
  return (
    <div data-story>
      <h3 className={styles.subtitle}>Recurrentes y cuotas</h3>
      <p className="mt-4 text-pretty text-ink-2">
        El plan de débito ya descontó {formatCLP(plan.recurringPending)} en
        pagos recurrentes y {formatCLP(plan.installmentsPending)} en cuotas por
        cobrar.
      </p>
      <ul className="mt-6 divide-y border-y">
        {recurring.map((r) => (
          <li key={r.label}>
            <ListRow
              title={r.label}
              meta={r.meta}
              value={formatCLP(r.amount)}
              valueNote={
                r.paid ? <span className="text-success">{r.note}</span> : r.note
              }
            />
          </li>
        ))}
        {installments.map((p) => (
          <li key={p.label} className="pb-3">
            <ListRow
              title={p.label}
              meta={p.meta}
              value={formatCLP(p.monthly)}
              valueNote={
                p.paid ? (
                  <span className="text-success">Pagada</span>
                ) : (
                  `quedan ${formatCLP(p.outstanding)}`
                )
              }
            />
            <ProgressBar
              value={p.progress}
              max={100}
              label={`Cuotas pagadas de ${p.label}`}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}

export function PlanSection() {
  return (
    <section id="plan" className={`${styles.wrap} ${styles.section}`}>
      <div
        data-story
        className="mb-12 flex flex-wrap items-end justify-between gap-5 lg:mb-20"
      >
        <h2 className={styles.title}>El plan de noviembre</h2>
        <p className="max-w-sm text-pretty text-ink-2">
          Datos de ejemplo al 18 de noviembre, con el arriendo pagado y la
          cartola conciliada. Prueba cómo se llegó a este monto.
        </p>
      </div>
      <div className={styles.spread}>
        <MonthSummary />
        <div className="space-y-20 lg:space-y-28">
          <RecurringExample />
          <AiSection />
          <StatementExample />
        </div>
      </div>
      <section
        id="compromisos"
        className="mt-16 border-t pt-16 lg:mt-28 lg:pt-24"
      >
        <h2 data-story className={styles.title}>
          Lo que falta por pagar
        </h2>
        <div className="mt-10 grid gap-14 lg:mt-16 lg:grid-cols-2 lg:gap-[9%]">
          <Commitments />
          <CategoryExample />
        </div>
      </section>
    </section>
  )
}
