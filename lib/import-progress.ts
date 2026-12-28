
export const IMPORT_STEPS = [
  {
    title: "Revisando tu correo",
    detail: "Leemos 3 meses de notificaciones de Banco de Chile",
  },
  {
    title: "Importando movimientos",
    detail: "Vinculamos cada movimiento a tus cuentas y tarjetas",
  },
  {
    title: "Categorizando con IA",
    detail: "Clasificamos tus gastos automáticamente",
  },
  { title: "Listo", detail: "Tu banco quedó conectado" },
] as const

export const IMPORT_STEP_DWELL_MS = [1200, 1500] as const

export function importStep(elapsedMs: number, resolved: boolean): number {
  const afterStep0 = IMPORT_STEP_DWELL_MS[0]
  const afterStep1 = afterStep0 + IMPORT_STEP_DWELL_MS[1]
  if (elapsedMs < afterStep0) return 0
  if (elapsedMs < afterStep1) return 1
  if (!resolved) return 2
  return 3
}
