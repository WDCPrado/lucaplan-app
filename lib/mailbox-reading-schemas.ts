import { z } from "zod"
import { todayKey } from "../arch/shared/today.ts"
import { historyMonths } from "../arch/shared/mail-history.ts"
import { READING_MODES } from "../arch/v1/domain/finance/mailbox-reading.ts"

const readingId = z.string().min(1).max(128)

export const readingConfiguration = z
  .strictObject({
    mailboxId: readingId,
    mode: z.enum(READING_MODES).optional(),
    externalTransfers: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.mode !== undefined || value.externalTransfers !== undefined,
    {
      message: "Elige al menos un cambio.",
    }
  )

export const readingDismiss = z.strictObject({
  mailboxId: readingId,
  dismissId: readingId,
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
