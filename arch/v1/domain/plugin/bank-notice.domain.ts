export const BANK_NOTICE_TYPES = ["ingreso", "compra", "transferencia", "pago", "devolucion", "reversa"] as const
export type BankNoticeType = (typeof BANK_NOTICE_TYPES)[number]

export const BANK_NOTICE_STATUSES = ["importado", "posible_registro", "no_registrado"] as const
export type BankNoticeStatus = (typeof BANK_NOTICE_STATUSES)[number]

export const BANK_NOTICE_HISTORY_DAYS = 90
export const NOTICE_EVIDENCE_HISTORY_DAYS = 365
export const BANK_NOTICE_SPAN_DAYS = 31
export const BANK_NOTICE_MAX_READS = 20
export const BANK_NOTICE_READ_WINDOW_MS = 10 * 60_000
