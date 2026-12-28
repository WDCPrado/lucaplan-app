"use client"

import { useEffect, useRef, useState } from "react"
import { Check, Mail, RotateCcw } from "lucide-react"
import { MovementRow } from "@/components/finance/movement-row"
import { formatCLP } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import { plan, rawToCategorized } from "./landing-data"
import styles from "./landing.module.css"
import { Phone, PhoneFigure } from "./phone"
import { prefersReducedMotion, useFirstView } from "./use-in-view"

const TOTAL = rawToCategorized.length
const STEP_MS = 1100

export function FlowSection() {
  const [done, setDone] = useState(TOTAL)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pending = rawToCategorized.slice(done).reduce((sum, { tx }) => sum + tx.amount, 0)

  function play() {
    clearTimeout(timer.current)
    if (prefersReducedMotion()) return
    const step = (next: number) => {
      setDone(next)
      if (next < TOTAL) timer.current = setTimeout(() => step(next + 1), STEP_MS)
    }
    step(0)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  const scene = useFirstView<HTMLDivElement>(play)

  return (
    <section id="como-funciona" className={`${styles.wrap} ${styles.section}`}>
      <div className="max-w-3xl">
        <h2 className={styles.title}>Compras, y tu plan se actualiza solo</h2>
        <p className={styles.lead}>
          Tu banco te avisa por correo. Luca Plan lee ese aviso, reconoce el
          comercio, le pone categoría y te dice cuánto te queda.
        </p>
      </div>
      <div ref={scene} className="mt-10 grid items-center gap-10 lg:mt-14 lg:grid-cols-2 lg:gap-16">
        <div>
          <h3 className="text-title font-semibold">Lo que manda tu banco</h3>
          <ul className="mt-4 grid gap-2.5">
            {rawToCategorized.map(({ raw, tx }, i) => {
              const read = i < done
              return (
                <li
                  key={tx.id}
                  className={cn(
                    "flex min-h-16 items-center gap-3 rounded-xl px-4 py-2.5 transition-[background-color,transform] duration-500 motion-reduce:transition-none",
                    i === done ? "translate-x-3 bg-primary-soft" : "bg-secondary"
                  )}
                >
                  {read ? (
                    <Check aria-hidden className="size-5 shrink-0 text-success" />
                  ) : (
                    <Mail aria-hidden className="size-5 shrink-0 text-primary" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-callout text-ink-2">Aviso de compra</span>
                    <span className="block truncate font-mono text-callout">{raw}</span>
                  </span>
                  <span className="font-semibold whitespace-nowrap">{formatCLP(tx.amount)}</span>
                </li>
              )
            })}
          </ul>
          <button
            type="button"
            onClick={play}
            className="press mt-3 -ml-3 inline-flex min-h-11 items-center gap-2 rounded-md px-3 font-semibold text-primary hover:bg-primary-soft motion-reduce:hidden"
          >
            <RotateCcw aria-hidden className="size-4" />
            Repetir
          </button>
        </div>
        <div>
          <h3 className="mx-auto mb-4 max-w-96 text-title font-semibold">Lo que ves en Luca Plan</h3>
          <Phone
            className="h-[33rem]"
            header={
              <PhoneFigure
                label="Te quedan"
                amount={formatCLP(plan.spendable.amount + pending)}
                note="para gastar este mes"
              />
            }
          >
            <ul>
              {rawToCategorized
                .slice(0, done)
                .reverse()
                .map(({ tx }) => (
                  <li key={tx.id} className="landing-row">
                    <MovementRowStatic tx={tx} />
                  </li>
                ))}
            </ul>
          </Phone>
        </div>
      </div>
    </section>
  )
}

function MovementRowStatic({ tx }: { tx: (typeof rawToCategorized)[number]["tx"] }) {
  return (
    <div inert className="-mx-2">
      <MovementRow tx={tx} />
    </div>
  )
}
