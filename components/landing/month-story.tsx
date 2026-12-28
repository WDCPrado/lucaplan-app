"use client"

import { useRef, useState } from "react"
import { ListRow } from "@/components/finance/blocks"
import { Button } from "@/components/ui/button"
import { formatCLP } from "@/lib/finance-format"
import { purchase, topUp } from "./landing-data"

const statementSteps = {
  start: {
    action: "Leer cartola de ejemplo",
    note: "Solo en la cartola",
    next: "preview",
  },
  preview: { action: "Aplicar", note: "Se agregará", next: "applied" },
  applied: {
    action: "Repetir ejemplo",
    note: "Agregada al plan",
    next: "start",
  },
} as const

export function StatementExample() {
  const [stage, setStage] = useState<keyof typeof statementSteps>("start")
  const step = statementSteps[stage]
  const action = useRef<HTMLButtonElement>(null)
  return (
    <section>
      <div className="grid gap-2">
        <ListRow
          title={purchase.description}
          meta="Ya está en el plan"
          value={formatCLP(purchase.amount)}
        />
        <ListRow
          title={topUp.description}
          meta={step.note}
          value={formatCLP(topUp.amount)}
        />
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button
          ref={action}
          type="button"
          className="min-h-11"
          onClick={() => setStage(step.next)}
        >
          {step.action}
        </Button>
        {stage === "preview" && (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => {
              setStage("start")
              action.current?.focus()
            }}
          >
            Cancelar
          </Button>
        )}
      </div>
      <p role="status" className="mt-4 text-pretty text-ink-2 empty:hidden">
        {stage === "preview" &&
          `Se agregará un cargo de ${formatCLP(topUp.amount)}. La compra del supermercado ya está registrada.`}
        {stage === "applied" &&
          "Cuenta conciliada al 18 de noviembre. Solo se agregó la carga."}
      </p>
    </section>
  )
}
