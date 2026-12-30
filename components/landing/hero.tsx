"use client"

import { useEffect, useRef, useState } from "react"
import { RotateCcw } from "lucide-react"
import { DayBars, Legend } from "@/components/finance/day-bars"
import { formatCLP } from "@/lib/finance-format"
import { monthBars } from "@/lib/month-bars"
import { LandingCtas } from "./landing-ctas"
import { pace } from "./landing-data"
import styles from "./landing.module.css"

const TODAY = pace.lastIndex
const STEP_MS = 130

function monthAt(index: number) {
  const spent = pace.spend.slice(0, index + 1).reduce((sum, amount) => sum + amount, 0)
  const available = pace.limit - spent
  const daysLeft = pace.days.length - Math.max(0, index)
  return {
    available,
    daysLeft,
    ...monthBars({ daily: pace.spend, budget: pace.limit, available, lastIndex: index, daysLeft }),
  }
}

export function Hero({ signupOpen }: { signupOpen: boolean }) {
  const [day, setDay] = useState(TODAY)
  const [preview, setPreview] = useState<number | null>(null)
  const index = preview ?? day
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const { available, daysLeft, bars, allowance, pace: daily, diff } = monthAt(index)

  function play() {
    clearTimeout(timer.current)
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setDay(TODAY)
    const step = (next: number) => {
      setDay(next)
      if (next < TODAY) timer.current = setTimeout(() => step(next + 1), next < 0 ? 700 : STEP_MS)
    }
    step(-1)
  }
  function choose(next: number) {
    clearTimeout(timer.current)
    setDay(next)
  }
  function stop() {
    clearTimeout(timer.current)
    setDay(TODAY)
  }

  useEffect(() => {
    timer.current = setTimeout(play, 900)
    return () => clearTimeout(timer.current)
  }, [])

  const tip =
    index < 0 ? "Empieza el mes" : `${index === TODAY ? "Hoy" : `${index + 1} nov`}: ${formatCLP(pace.spend[index])}`

  return (
    <section className="cobalt bg-background text-foreground">
      <div className={`${styles.wrap} ${styles.hero}`}>
        <div className="@container min-w-0">
          <h1 className={styles.headline}>
            Te quedan
            <span className="block text-remaining" style={{ fontSize: "min(11rem, 21.5cqi)" }}>
              {formatCLP(available)}
            </span>
            para gastar en {daysLeft} {daysLeft === 1 ? "día" : "días"}
          </h1>
          <p className={styles.lead}>
            Luca Plan ordena los avisos de tu banco y descuenta lo que ya
            gastaste y los pagos que vienen. Sin pedirte claves bancarias.
          </p>
          <div className="mt-7">
            <LandingCtas signupOpen={signupOpen} />
          </div>
        </div>
        <figure className="min-w-0">
          <DayBars
            days={pace.days}
            bars={bars}
            top={monthAt(TODAY).top}
            pace={daily}
            index={index}
            lastIndex={TODAY}
            tip={tip}
            label="Día del mes de ejemplo"
            onPreview={setPreview}
            onSelect={choose}
            onFocus={stop}
          />
          <figcaption className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-callout">
            <Legend mark={<i className="w-3.5 border-t-2 border-dashed border-pace" />} name="Contra tu ritmo">
              {index < 0 || diff === 0 ? "Vas justo" : `Vas ${formatCLP(Math.abs(diff))} ${diff > 0 ? "sobre" : "bajo"}`}
            </Legend>
            <Legend mark={<i className="size-3 rounded-xs bg-remaining" />} name="Puedes gastar">
              <span className="text-remaining">{formatCLP(allowance)} al día</span>
            </Legend>
            <button
              type="button"
              onClick={play}
              className="press ml-auto inline-flex min-h-11 items-center gap-2 rounded-md px-3 font-semibold hover:bg-secondary motion-reduce:hidden"
            >
              <RotateCcw aria-hidden className="size-4" />
              Repetir ejemplo
            </button>
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
