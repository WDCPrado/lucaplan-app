"use client"

import { type ReactNode, useEffect, useRef, useState } from "react"
import { ArrowUp, Check, Loader } from "lucide-react"
import { Segmented } from "@/components/finance/segmented"
import { ProgressBar } from "@/components/finance/blocks"
import { dailyAllowance } from "@/lib/day-spend"
import { formatCLP } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import { categories, pace, plan } from "./landing-data"
import { prefersReducedMotion, useFirstView } from "./use-in-view"

const DAYS_LEFT = pace.daysLeft + 1
const PER_DAY = dailyAllowance(plan.spendable.amount, DAYS_LEFT)
const free = (c: (typeof categories)[number]) => c.limit - c.used - c.committed
const tightest = [...categories].sort((a, b) => free(a) / a.limit - free(b) / b.limit).slice(0, 3)
const food = categories.find((c) => c.name === "Comida")!
const NEW_LIMIT = 180000
const RAISE = NEW_LIMIT - food.limit
const RAISED = Math.min(plan.spendable.margin, plan.spendable.plannedLeft + RAISE)

type Chat = {
  id: string
  question: string
  tool: string
  answer: string
  result: ReactNode
}

function Figures({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-3">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-lg bg-secondary px-4 py-3">
          <dt className="text-callout text-ink-2">{label}</dt>
          <dd className="font-heading text-[1.5rem] leading-8 font-semibold tracking-tight whitespace-nowrap">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const CHATS: Chat[] = [
  {
    id: "finde",
    question: "¿Cuánto puedo gastar este fin de semana?",
    tool: "Resumen del mes",
    answer: `Te quedan ${formatCLP(plan.spendable.amount)} para ${DAYS_LEFT} días. Entre sábado y domingo puedes gastar unos ${formatCLP(PER_DAY * 2)} sin salirte de tu plan.`,
    result: <Figures items={[["Por día", formatCLP(PER_DAY)], ["Fin de semana", formatCLP(PER_DAY * 2)]]} />,
  },
  {
    id: "justo",
    question: "¿En qué voy más justo este mes?",
    tool: "Presupuesto por categoría",
    answer: `En ${tightest[0].name}: quedan ${formatCLP(free(tightest[0]))} de ${formatCLP(tightest[0].limit)}, contando los ${formatCLP(tightest[0].committed)} que faltan por cobrar. Después vienen ${tightest[1].name} y ${tightest[2].name}.`,
    result: (
      <ul className="grid gap-3 rounded-lg bg-secondary px-4 py-3">
        {tightest.map((c) => (
          <li key={c.name}>
            <div className="mb-1.5 flex justify-between gap-3 text-callout">
              <span className="font-semibold">{c.name}</span>
              <span>quedan {formatCLP(free(c))}</span>
            </div>
            <ProgressBar spending value={c.used} committed={c.committed} max={c.limit} label={`Gastado de ${c.name}`} />
          </li>
        ))}
      </ul>
    ),
  },
  {
    id: "tope",
    question: `Sube el tope de Comida a ${formatCLP(NEW_LIMIT)}`,
    tool: "Cambiar tope de categoría",
    answer: `Listo, Comida pasó de ${formatCLP(food.limit)} a ${formatCLP(NEW_LIMIT)}. Ahora te quedan ${formatCLP(free(food) + RAISE)} en esa categoría y ${formatCLP(RAISED)} en el mes.`,
    result: <Figures items={[["Comida", formatCLP(NEW_LIMIT)], ["Te quedan", formatCLP(RAISED)]]} />,
  },
]

type Phase = "typing" | "calling" | "answering" | "done"

const TYPE_MS = 42
const CALL_MS = 1500
const ANSWER_MS = 16

export function AgentChat() {
  const [host, setHost] = useState<"claude" | "chatgpt">("claude")
  const [chat, setChat] = useState(CHATS[0])
  const [phase, setPhase] = useState<Phase>("done")
  const [count, setCount] = useState(0)
  const touched = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  function play(next: Chat) {
    clearTimeout(timer.current)
    setChat(next)
    if (prefersReducedMotion()) return setPhase("done")
    const run = (phase: Phase, length: number, every: number, after: () => void) => {
      setPhase(phase)
      const tick = (n: number) => {
        setCount(n)
        timer.current = setTimeout(() => (n < length ? tick(n + 1) : after()), every)
      }
      tick(0)
    }
    run("typing", next.question.length, TYPE_MS, () => {
      setPhase("calling")
      timer.current = setTimeout(
        () => run("answering", next.answer.length, ANSWER_MS, () => setPhase("done")),
        CALL_MS
      )
    })
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  const panel = useFirstView<HTMLDivElement>(() => {
    if (!touched.current) play(CHATS[0])
  })
  function choose(next: Chat) {
    touched.current = true
    play(next)
  }

  const sent = phase !== "typing"
  const answered = phase === "answering" || phase === "done"
  const name = host === "claude" ? "Claude" : "ChatGPT"

  return (
    <div ref={panel} className="min-w-0">
      <div className="overflow-hidden rounded-2xl bg-card text-foreground shadow-(--shadow-float)">
        <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
          <Segmented
            label="Asistente"
            value={host}
            onChange={(value) => {
              setHost(value)
              choose(chat)
            }}
            options={[
              { value: "claude", label: "Claude" },
              { value: "chatgpt", label: "ChatGPT" },
            ]}
            className="w-52"
          />
          <span className="text-callout text-ink-3">Ejemplo</span>
        </div>
        <div aria-live="polite" className="sr-only">
          <p>Tú: {chat.question}</p>
          <p>{name}: {chat.answer}</p>
        </div>
        <div aria-hidden className="flex h-[29rem] flex-col justify-end gap-4 overflow-hidden px-4 py-5 sm:h-[25rem] sm:px-5">
          {sent && (
            <p className="landing-bubble ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-primary-foreground">
              {chat.question}
            </p>
          )}
          {sent && (
            <p className="landing-bubble flex items-center gap-2 text-callout text-ink-2">
              {answered ? (
                <Check className="size-4 text-success" />
              ) : (
                <Loader className="size-4 animate-spin motion-reduce:animate-none" />
              )}
              Luca Plan: {chat.tool}
            </p>
          )}
          {answered && (
            <p className="text-title leading-relaxed text-pretty">
              {phase === "done" ? chat.answer : chat.answer.slice(0, count)}
              {phase === "answering" && <span className="landing-caret" />}
            </p>
          )}
          {phase === "done" && <div className="landing-bubble">{chat.result}</div>}
        </div>
        <div aria-hidden className="mx-4 mb-4 flex min-h-14 items-center gap-3 rounded-xl bg-secondary py-2 pr-2 pl-4 sm:mx-5 sm:mb-5">
          <span className={cn("min-w-0 flex-1", sent && "text-ink-3")}>
            {sent ? `Escríbele a ${name}` : chat.question.slice(0, count)}
            {!sent && <span className="landing-caret" />}
          </span>
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-lg transition-colors",
              sent ? "bg-surface-3 text-ink-3" : "bg-primary text-primary-foreground"
            )}
          >
            <ArrowUp className="size-5" />
          </span>
        </div>
      </div>
      <div role="group" aria-label="Prueba otra pregunta" className="cobalt mt-4 flex flex-wrap gap-2 text-foreground">
        {CHATS.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={c.id === chat.id}
            onClick={() => choose(c)}
            className="press min-h-11 rounded-lg bg-secondary px-4 py-2 text-left text-callout font-semibold hover:bg-surface-3 aria-pressed:bg-foreground aria-pressed:text-hero-ink"
          >
            {c.question}
          </button>
        ))}
      </div>
    </div>
  )
}
