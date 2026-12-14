"use client"

import { useState } from "react"
import { MovementRow } from "@/components/finance/movement-row"
import { rawToCategorized } from "./landing-data"
import styles from "./landing.module.css"

export function AiSection() {
  const [selected, setSelected] = useState(rawToCategorized[0])
  return (
    <section id="ia" data-story>
      <p className={styles.caption}>12 de noviembre</p>
      <h3 className={`${styles.subtitle} mt-3`}>
        Del correo a tus movimientos
      </h3>
      <p className={styles.lead}>
        Elige un movimiento para comparar el aviso del banco con la categoría sugerida.
      </p>
      <ul className="mt-5 grid gap-1">
        {rawToCategorized.map((entry) => (
          <li key={entry.tx.id}>
            <MovementRow
              tx={entry.tx}
              onOpen={() => setSelected(entry)}
              className={`border-l-2 py-1 ${selected === entry ? "border-primary bg-secondary" : "border-transparent"}`}
            />
          </li>
        ))}
      </ul>
      <div role="status" className="mt-5">
        <p className="text-callout text-ink-2">
          Glosa del aviso
        </p>
        <p className="mt-1 font-mono wrap-anywhere">{selected.raw}</p>
        <p className="mt-2 flex flex-wrap items-baseline gap-x-3 text-callout text-ink-2">
          Categoría sugerida
          <span className="font-semibold text-primary">{selected.tx.categoryName}</span>
        </p>
      </div>
      <p className="mt-5 text-pretty text-ink-2">
        Puedes clasificar a mano o con IA y aplicar tus cambios a compras similares.
      </p>
    </section>
  )
}
