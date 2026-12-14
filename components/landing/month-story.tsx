"use client"

import { useRef, useState } from "react"
import { ListRow } from "@/components/finance/blocks"
import { Button } from "@/components/ui/button"
import { formatCLP } from "@/lib/finance-format"
import { purchase, recurring, topUp } from "./landing-data"
import styles from "./landing.module.css"

// Ejercicios independientes sobre un mes ya resuelto. No se leen ni se guardan datos personales.
export function RecurringExample() {
  const [decision, setDecision] = useState<"confirmed" | "discarded" | null>(
    null
  )
  const action = useRef<HTMLButtonElement>(null)
  const rent = recurring[0]
  return (
    <section data-story>
      <p className={styles.caption}>5 de noviembre</p>
      <h3 className={`${styles.subtitle} mt-3`}>¿Ese cargo es el arriendo?</h3>
      <p className={styles.lead}>
        La descripción cambió. ¿Reconoces la transferencia?
      </p>
      <div className="mt-5 grid gap-2">
        <ListRow
          title={rent.label}
          meta="Recurrente mensual"
          value={formatCLP(rent.amount)}
        />
        <ListRow
          title="Transferencia a C. Soto"
          meta="Glosa del banco"
          value={formatCLP(rent.amount)}
        />
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button
          ref={action}
          type="button"
          className="min-h-11"
          onClick={() => setDecision(decision ? null : "confirmed")}
        >
          {decision ? "Repetir ejemplo" : "Confirmar pago"}
        </Button>
        {!decision && (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => {
              setDecision("discarded")
              action.current?.focus()
            }}
          >
            Descartar
          </Button>
        )}
      </div>
      <p role="status" className="mt-4 text-pretty text-ink-2 empty:hidden">
        {decision === "confirmed" &&
          "Arriendo pagado. El cargo reemplazó la reserva de noviembre."}
        {decision === "discarded" &&
          "El cargo queda aparte y el arriendo sigue pendiente."}
      </p>
    </section>
  )
}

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
    <section id="conciliacion" data-story>
      <p className={styles.caption}>18 de noviembre</p>
      <h3 className={`${styles.subtitle} mt-3`}>Una carga Bip! sin aviso</h3>
      <p className={styles.lead}>
        Compara la cartola con los avisos del banco antes de aplicar los cambios.
      </p>
      <div className="mt-5 grid gap-2">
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
