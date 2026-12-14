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
        Pediste comida y el banco te mandó un aviso. La IA usa la glosa y tus
        categorías para clasificar la compra. Elige un movimiento para ver cómo
        llegó.
      </p>
      <ul className="mt-6 divide-y border-y">
        {rawToCategorized.map((entry) => (
          <li key={entry.tx.id}>
            <MovementRow
              tx={entry.tx}
              onOpen={() => setSelected(entry)}
              className={`rounded-none border-l-2 py-1 ${selected === entry ? "border-primary bg-secondary" : "border-transparent"}`}
            />
          </li>
        ))}
      </ul>
      <div role="status" className="mt-5">
        <p className="text-callout text-ink-2">
          Glosa del aviso · {selected.tx.description}
        </p>
        <p className="mt-1 font-mono wrap-anywhere">{selected.raw}</p>
        <p className="mt-1 font-medium text-primary">
          Categoría · {selected.tx.categoryName}
        </p>
      </div>
      <p className="mt-5 text-pretty text-ink-2">
        Si corriges una categoría, puedes aplicar el cambio a movimientos
        similares. La IA es opcional. Sin ella puedes clasificarlos tú.
      </p>
    </section>
  )
}
