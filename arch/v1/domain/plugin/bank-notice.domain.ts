// Avisos del banco que se consultan desde el chat: tipos, estados y límites de la consulta.
export const BANK_NOTICE_TYPES = ["ingreso", "compra", "transferencia", "pago", "devolucion", "reversa"] as const
export type BankNoticeType = (typeof BANK_NOTICE_TYPES)[number]

// Frente al registro de Luca Plan: el mismo aviso ya es un movimiento, hay uno parecido, o ninguno.
export const BANK_NOTICE_STATUSES = ["importado", "posible_registro", "no_registrado"] as const
export type BankNoticeStatus = (typeof BANK_NOTICE_STATUSES)[number]

export const BANK_NOTICE_HISTORY_DAYS = 90
export const BANK_NOTICE_SPAN_DAYS = 31
// Cada consulta relee el correo: tope por persona en la ventana.
export const BANK_NOTICE_MAX_READS = 20
export const BANK_NOTICE_READ_WINDOW_MS = 10 * 60_000
