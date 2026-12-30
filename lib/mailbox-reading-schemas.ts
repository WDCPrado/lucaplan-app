import { z } from "zod"
import { todayKey } from "../arch/shared/today.ts"
import { historyMonths } from "../arch/shared/mail-history.ts"
import { READING_MODES } from "../arch/v1/domain/finance/mailbox-reading.ts"

const readingId = z.string().min(1).max(128)

export const noticeSelection = z.strictObject({
  mailboxId: readingId,
  noticeId: readingId,
  revision: z.int().nonnegative(),
  permissionVersion: z.string().regex(/^[0-9a-f]{64}$/),
})

export const noticeCorrection = z
  .strictObject({
    accountId: z.string().trim().min(1, "Elige una cuenta.").max(128),
    amount: z
      .number()
      .positive("Ingresa un monto mayor que cero.")
      .max(999_999_999_999, "El monto es demasiado alto."),
    currency: z.enum(["CLP", "USD"]),
    date: z.iso
      .date("Elige una fecha válida.")
      .refine(
        (date) => date >= "2000-01-01" && date <= todayKey(),
        "Elige una fecha entre el año 2000 y hoy."
      ),
  })
  .superRefine((data, ctx) => {
    const digits = data.currency === "CLP" ? 0 : 2
    if (Number(data.amount.toFixed(digits)) !== data.amount)
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message: digits ? "Usa hasta dos decimales." : "Ingresa pesos enteros.",
      })
  })

export const noticeReview = z.discriminatedUnion("action", [
  noticeSelection.extend({ action: z.literal("inspect") }),
  noticeSelection.extend({ action: z.literal("retry") }),
  noticeCorrection.safeExtend({
    ...noticeSelection.shape,
    action: z.literal("correct"),
  }),
])

export type NoticeReview = z.infer<typeof noticeReview>
export type NoticeCorrection = z.infer<typeof noticeCorrection>

const reviewMessages: Record<string, string> = {
  amount: "No se pudo verificar un monto único en la moneda del aviso.",
  date: "Falta una fecha válida o hay fechas distintas.",
  account: "Falta el número completo de la cuenta de destino.",
  bank: "No se pudo identificar el banco de destino.",
  banks: "Hay dos bancos de destino distintos en el aviso.",
  sections:
    "Hay más de una sección de destino. Revisa el banco y la cuenta en la cartola.",
  state: "No queda claro si el banco ordenó o recibió la transferencia.",
  instrument: "No se pudo identificar la cuenta o tarjeta del cargo.",
  unmatched:
    "El destino no coincide con una única cuenta vinculada a este correo. Revisa también Traspasos propios.",
  cash_account: "No se identificó la cuenta desde la que se pagó la tarjeta.",
  copies:
    "Hay copias distintas del mismo correo. Compara los datos con la cartola.",
  duplicate:
    "Hay un movimiento parecido. Revisa la cartola antes de registrarlo otra vez.",
  refund:
    "El aviso indica una devolución. Compruébala en tu cartola antes de registrar un gasto.",
  discount:
    "El correo menciona un descuento y el monto del cargo no es seguro.",
  reader_amount: "Las reglas y Luna leyeron montos o monedas diferentes.",
  reader_date: "Las reglas y Luna leyeron fechas diferentes.",
  reader_account:
    "Las reglas y Luna identificaron cuentas o bancos diferentes.",
  reader_kind: "Las reglas y Luna no coinciden en el tipo de operación.",
  reader_conflict:
    "Luna detectó datos contradictorios. Contrástalos con la cartola.",
  not_recognized:
    "No se reconoció el formato del aviso. Revisa los datos en la cartola.",
  incomplete: "La lectura guardada está incompleta. Vuelve a revisar el aviso.",
  conflict:
    "La lectura guardada tiene diferencias. Contrástala con la cartola.",
  previous_conflict:
    "La lectura anterior detectó una diferencia. Compara estos datos con la cartola.",
  previous_incomplete:
    "La lectura anterior quedó incompleta. Ahora puedes comprobar los datos detectados.",
  bank_text:
    "El texto adicional del correo parecía indicar otro banco. Ahora se distingue del banco de destino.",
  unavailable: "Luna no respondió. Puedes volver a intentarlo.",
  not_found:
    "No se encontró el correo original. Puedes completar los datos con tu cartola.",
  provider:
    "No se pudo consultar el correo. Revisa la conexión o completa los datos con tu cartola.",
  restricted:
    "Este emisor no está autorizado para este correo. Revisa los permisos de lectura.",
  order:
    "El comprobante solo confirma una orden. Verifica el abono en la cartola.",
  credit: "El banco informó un abono. Comprueba que aparezca en tu cartola.",
  corrected: "Guardaste una corrección manual para este aviso.",
}

export const isReviewCode = (code: string) =>
  Object.hasOwn(reviewMessages, code)

export function issueLabel(code: string): string {
  return isReviewCode(code)
    ? reviewMessages[code]
    : "Revisa los datos de este aviso con tu cartola."
}

export const readingConfiguration = z
  .strictObject({
    mailboxId: readingId,
    mode: z.enum(READING_MODES).optional(),
    lunaContext: z.boolean().optional(),
    externalTransfers: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.mode !== undefined ||
      value.externalTransfers !== undefined ||
      value.lunaContext !== undefined,
    {
      message: "Elige al menos un cambio.",
    }
  )

export const readingDismiss = z.strictObject({
  mailboxId: readingId,
  dismissId: readingId,
  revision: noticeSelection.shape.revision,
  permissionVersion: noticeSelection.shape.permissionVersion,
})

export const readingChange = z.union([readingConfiguration, readingDismiss])

export const readingHistory = z
  .strictObject({
    mailboxId: readingId,
    permissionVersion: z.string().regex(/^[0-9a-f]{64}$/),
    mode: z.enum(READING_MODES),
    useLuna: z.boolean(),
    externalTransfers: z.boolean(),
    scope: z.enum(["transfers", "all"]).default("transfers"),
    monthOffset: z.number().int().min(0),
    until: z.iso.datetime(),
    sinceMonth: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
  })
  .refine((value) => value.scope === "all" || value.monthOffset <= 11, {
    message: "La revisión de transferencias permite hasta doce meses.",
    path: ["monthOffset"],
  })
  .refine((value) => value.scope === "all" || value.sinceMonth === undefined, {
    message:
      "El mes de inicio corresponde a la recuperación de avisos vinculados.",
    path: ["sinceMonth"],
  })

export const readingHistoryWindow = z
  .strictObject({
    months: z.enum(["1", "3", "12", "custom"]),
    sinceMonth: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Elige un mes válido.")
      .optional(),
  })
  .refine(
    (value) =>
      value.months !== "custom" ||
      Boolean(value.sinceMonth && value.sinceMonth <= todayKey().slice(0, 7)),
    { message: "Elige un mes que no sea futuro.", path: ["sinceMonth"] }
  )

const count = z.number().int().nonnegative()
export const readingHistorySession = z
  .strictObject({
    until: z.iso.datetime(),
    window: readingHistoryWindow,
    progress: z.strictObject({
      next: count,
      examined: count,
      pending: count,
      created: count,
      skipped: count,
    }),
  })
  .refine(({ until, window, progress }) => {
    const anchor = new Date(until)
    if (!Number.isFinite(anchor.getTime())) return false
    const age = Date.now() - anchor.getTime()
    const months =
      window.months === "custom"
        ? historyMonths(anchor, window.sinceMonth ?? "")
        : Number(window.months)
    return age >= -60_000 && age <= 86_400_000 && progress.next <= months
  })

export type ReadingHistorySession = z.infer<typeof readingHistorySession>
export type ReadingHistory = z.infer<typeof readingHistory>
export type ReadingHistoryWindow = z.infer<typeof readingHistoryWindow>

export type ReadingConfiguration = z.infer<typeof readingConfiguration>
export type ReadingDismiss = z.infer<typeof readingDismiss>
export type ReadingChange = z.infer<typeof readingChange>
