// Umbral de aviso del presupuesto mensual: el % del límite global que, al ser CRUZADO por un
// gasto, dispara la notificación. Preferencia de cada persona, no cuelga de un mes.

// Con qué parte quien nunca tocó sus alertas. Quitarlas todas también es una elección y se respeta.
export const DEFAULT_ALERT_PERCENTS = [80, 100]

export type BudgetAlert = {
  id: string
  percent: number
}

// Rango permitido. Bajo el 5% cualquier gasto dispararía el aviso; el 100% es el techo porque el
// aviso de sobrepaso ya reporta el % real alcanzado (125%, 180%…), así que un umbral sobre 100 no
// agrega nada. Enteros: medio punto porcentual no cambia ninguna decisión.
export const MIN_ALERT_PERCENT = 5
export const MAX_ALERT_PERCENT = 100

export class InvalidBudgetAlertError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvalidBudgetAlertError"
  }
}

export class DuplicateBudgetAlertError extends Error {
  constructor(percent: number) {
    super(`Ya existe una alerta al ${percent}%`)
    this.name = "DuplicateBudgetAlertError"
  }
}

export interface BudgetAlertRepository {
  list(userId: string): Promise<BudgetAlert[]>
  /** Crea el umbral o cambia el % de uno existente (`id`). El % es único. */
  save(userId: string, input: { id?: string; percent: number }): Promise<BudgetAlert>
  delete(userId: string, id: string): Promise<void>
}
