import { z } from "zod"
import {
  CREDIT_KINDS,
  INTERNAL_KINDS,
} from "../../arch/v1/domain/finance/finance.domain.ts"
import { STATEMENT_ROW_KINDS } from "../../arch/v1/domain/finance/bank-reconciliation.domain.ts"

const id = z.string().trim().min(1).max(200)
const money = z.number().finite().nonnegative()
const currency = z.enum(["CLP", "USD"])
const evidence = z.string().trim().min(1).max(2000)
const bucket = z.strictObject({
  kind: z.enum([
    "cash",
    "overdraft",
    "credit_national",
    "credit_international",
  ]),
  currency,
  limit: money.describe("Cupo total de la línea o tarjeta. En cash usa 0."),
  used: money.describe("Cupo utilizado, distinto del monto facturado o pago mínimo. En cash usa 0."),
  available: z.number().finite().describe(
    "En cash, saldo de la cuenta sin línea. Para crédito, cupo disponible al corte (limit menos used)."
  ),
})
const settled = z.strictObject({
  date: z.iso.date(),
  description: z.string().trim().min(1).max(2000),
  amount: money.positive(),
  currency,
  categoryId: id
    .nullable()
    .describe(
      "Categoría final; conserva la actual salvo evidencia para cambiarla"
    ),
  evidence: evidence.describe(
    "Documento y fila bancaria que justifican la corrección"
  ),
})
export const bankReconciliationSchema = z.strictObject({
  accountId: id,
  snapshotAt: z.iso.datetime({ offset: true }).describe(
    "Corte de los saldos del documento en ISO 8601 con zona. No uses la hora actual ni la fecha límite de pago."
  ),
  source: z.string().trim().min(1).max(2000).describe(
    "Tipo de documento, banco, últimos dígitos de la cuenta y período. Omite datos personales innecesarios."
  ),
  cardCorrections: z
    .array(
      z.strictObject({
        planId: id.describe(
          "Plan card de esta tarjeta; obtén el plan y todos sus IDs con ver_plan_cuotas"
        ),
        totalAmount: money
          .positive()
          .describe(
            "Total financiado respaldado por el banco, incluidos intereses cuando correspondan; debe sumar todas las cuotas. No cambia el importe de la compra origen."
          ),
        evidence: settled.shape.evidence.describe(
          "Documento y líneas que respaldan el total financiado y los importes del cronograma de tarjeta"
        ),
        items: z
          .array(
            z.strictObject({
              itemId: id,
              amount: money.describe(
                "Importe de la cuota. Solo cambian las pendientes; conserva exactamente los importes de las registradas o fuera de la app, incluidos ceros históricos."
              ),
            })
          )
          .min(1)
          .max(1000)
          .describe(
            "Todas las cuotas del plan una vez cada una, incluidas las ya registradas. Conserva fechas, IDs y vínculos; no registra gastos ni pagos."
          ),
      })
    )
    .max(20)
    .optional()
    .describe(
      "Corrige el total financiado y los importes pendientes de planes card con evidencia bancaria. Preserva la compra origen, las cuotas registradas y los saldos por este ajuste. No usar para loan ni repetir la compra o sus cuotas registradas en corrections."
    ),
  loanCorrections: z
    .array(
      z.strictObject({
        planId: id.describe(
          "Plan de tipo loan de esta cuenta; obtén sus IDs con ver_plan_cuotas"
        ),
        totalAmount: money
          .positive()
          .describe(
            "Total a devolver confirmado por el banco, en la moneda del plan; debe sumar todas las cuotas"
          ),
        evidence: settled.shape.evidence.describe(
          "Documento y líneas que justifican el total y el cronograma completo del préstamo o avance"
        ),
        items: z
          .array(
            z.strictObject({
              itemId: id,
              amount: money
                .positive()
                .describe(
                  "Monto bancario de esta cuota; corrige también su movimiento si ya existe, sin cambiar fechas ni vínculos"
                ),
            })
          )
          .min(1)
          .max(1000)
          .describe(
            "Todas las cuotas del plan, una vez cada una, incluidas las pagadas y fuera de la app. No crea movimientos para las pendientes."
          ),
      })
    )
    .max(20)
    .optional()
    .describe(
      "Corrección completa de préstamos/avances loan contra cartola. Conserva moneda, fechas, cuenta, categoría e IDs. No usar para planes card ni repetir sus movimientos en corrections."
    ),
  buckets: z.array(bucket).min(1).max(4).describe(
    "Una medición por cada saldo de la cuenta al mismo corte. Corriente: cash y overdraft si existe. Tarjeta: credit_national (CLP) y credit_international (USD) si existe. No completes datos ausentes con ceros."
  ),
  includedSameDayIds: z
    .array(id)
    .max(500)
    .describe(
      "IDs del día del corte que el documento ya incluye; no asumir por fecha de importación"
    ),
  excludedSameDayIds: z
    .array(id)
    .max(500)
    .optional()
    .describe(
      "IDs del día del corte que el documento NO incluye (sin fila en la cartola): se reproyectan como posteriores al corte"
    ),
  corrections: z
    .array(
      settled.extend({
        transactionId: id,
        settleRecurringCharge: z
          .boolean()
          .optional()
          .describe(
            "True solo para liquidar un cobro recurrente confirmado con evidencia bancaria. Conserva vínculo, categoría y condiciones futuras del plan; no aplica a ingresos ni cuotas."
          ),
        incomeSourceId: id
          .nullable()
          .optional()
          .describe(
            "Solo en un abono de ingreso (creditKind income): el ingreso programado al que corresponde, en su misma moneda; null lo desvincula. Ausente conserva el vínculo actual. El abono cubre el monto programado sin modificarlo."
          ),
      })
    )
    .max(200),
  retentions: z
    .array(
      z.strictObject({
        transactionId: id,
        evidence: evidence.describe(
          "Por qué la cartola no trae este cargo del correo (documento y rango revisado)"
        ),
      })
    )
    .max(200)
    .optional()
    .describe(
      "Solo si la persona confirma que no se cobró el aviso sin par. Usa before.id y evidence de retentionNotices y quita el ID de excludedSameDayIds. Queda reversed. No aplica con reembolso vinculado."
    ),
  additions: z
    .array(
      settled
        .extend({
          direction: z.enum(["debit", "credit"]),
          isInternal: z.boolean(),
          creditKind: z
            .enum(CREDIT_KINDS)
            .optional()
            .describe(
              "Obligatorio en un abono no interno: income (cuenta como ingreso del plan; categoría de ingreso), reimbursement o reversal (sin categoría o de gasto)"
            ),
          internalKind: z
            .enum(INTERNAL_KINDS)
            .optional()
            .describe(
              "Obligatorio si isInternal. Altas permitidas: overdraft_draw, overdraft_payment y own_transfer en cuenta corriente; card_payment va por su flujo e installment_source lo crea el plan de cuotas"
            ),
          incomeSourceId: id
            .nullable()
            .optional()
            .describe(
              "Opcional y solo con creditKind income: el ingreso programado al que corresponde este abono, en su misma moneda. El abono cubre el monto programado sin modificarlo."
            ),
          reversalOfId: id
            .optional()
            .describe(
              "Opcional y solo con creditKind reversal: el cargo de la app que este abono anula, que queda anulado (reversed). Sin él, el reverso se da de alta solo. Se rechaza si el cargo tiene un reembolso vinculado"
            ),
          distinctFrom: z
            .array(
              z.strictObject({
                transactionId: id,
                evidence: z
                  .string()
                  .trim()
                  .min(1)
                  .max(2000)
                  .describe(
                    "Fila bancaria independiente del candidato: explica por qué son dos operaciones distintas"
                  ),
              })
            )
            .max(200)
            .optional()
            .describe(
              "Candidatos revisados que son otros cargos reales. Debe enumerar exactamente todos los candidatos detectados, sin IDs ajenos ni omisiones."
            ),
        })
        .superRefine((a, ctx) => {
          const kindedCredit = a.direction === "credit" && !a.isInternal
          if (kindedCredit !== (a.creditKind !== undefined))
            ctx.addIssue({
              code: "custom",
              path: ["creditKind"],
              message: kindedCredit
                ? "Un abono no interno necesita creditKind"
                : "creditKind solo va en un abono no interno",
            })
          if (a.isInternal !== (a.internalKind !== undefined))
            ctx.addIssue({
              code: "custom",
              path: ["internalKind"],
              message: a.isInternal
                ? "Un movimiento interno necesita internalKind"
                : "internalKind solo va en un movimiento interno",
            })
          if (a.incomeSourceId != null && a.creditKind !== "income")
            ctx.addIssue({
              code: "custom",
              path: ["incomeSourceId"],
              message: "incomeSourceId solo va con creditKind income",
            })
          if (a.reversalOfId !== undefined && a.creditKind !== "reversal")
            ctx.addIssue({
              code: "custom",
              path: ["reversalOfId"],
              message: "reversalOfId solo va con creditKind reversal",
            })
        })
    )
    .max(200)
    .describe(
      "Solo movimientos sin contraparte tras revisar candidatos; no crear reemplazos para cambiar moneda"
    ),
})
export type BankReconciliationInput = z.infer<typeof bankReconciliationSchema>

// Dirección que fija cada tipo de fila; los que no están aquí van en ambos sentidos según la cuenta
// (un pago de tarjeta es cargo en la corriente y abono en la tarjeta).
const ROW_DIRECTION: Partial<
  Record<(typeof STATEMENT_ROW_KINDS)[number], "debit" | "credit">
> = {
  purchase: "debit",
  fee: "debit",
  installment: "debit",
  overdraft_payment: "debit",
  transfer: "credit",
  income: "credit",
  reimbursement: "credit",
  reversal: "credit",
  overdraft_draw: "credit",
}

const statementRow = z.strictObject({
  date: z.iso.date().describe("Fecha de la fila bancaria, aunque difiera del aviso de correo."),
  description: z.string().trim().min(1).max(2000).describe("Glosa literal de la fila."),
  amount: money.positive().describe("Importe positivo liquidado en la fila. CLP entero o USD con hasta dos decimales."),
  currency: currency.describe("Moneda de liquidación. Un aviso en pesos puede terminar en el cupo USD."),
  direction: z.enum(["debit", "credit"]).describe("Cargo o abono desde esta cuenta. Pagar la tarjeta es cargo en corriente y abono en tarjeta."),
  kind: z.enum(STATEMENT_ROW_KINDS).describe(
    "Distingue ingreso, devolución de un tercero (reimbursement) y anulación (reversal). Transferencia recibida de origen incierto: transfer. Usa own_transfer solo con evidencia de cuentas propias. Separa comisión o interés (fee), pago de tarjeta (card_payment) y cuota facturada (installment)."
  ),
  // ponytail: nullish para aceptar el null del json_schema strict de OpenAI y la omisión del MCP.
  installment: z
    .strictObject({
      n: z.int().positive(),
      of: z.int().positive(),
    })
    .refine((i) => i.n <= i.of, "La cuota no puede pasar del total")
    .nullish()
    .describe("Número de cuota y total según la factura. No deduzcas el total financiado de una sola línea."),
  originalAmount: z
    .strictObject({ amount: money.positive(), currency })
    .nullish()
    .describe("Importe y moneda de origen solo si figuran en el documento. No lo registres como otra compra."),
})

/** La cartola tal como la lee la extracción (OpenAI o el agente del usuario). El archivo no se guarda. */
export const statementDocumentSchema = z.strictObject({
  snapshotAt: bankReconciliationSchema.shape.snapshotAt,
  source: bankReconciliationSchema.shape.source,
  buckets: bankReconciliationSchema.shape.buckets,
  rows: z
    .array(
      statementRow.refine(
        (r) => (ROW_DIRECTION[r.kind] ?? r.direction) === r.direction,
        {
          path: ["direction"],
          message: "La dirección no corresponde al tipo de fila",
        }
      )
    )
    .max(2000)
    .describe("Una fila por movimiento de esta cuenta. Excluye encabezados, subtotales, saldos y resúmenes de pago."),
})
export type StatementDocument = z.infer<typeof statementDocumentSchema>

const addition = bankReconciliationSchema.shape.additions.element

// Movimiento de la app tal como lo devuelven la propuesta y la previsualización. Sin `strict`: la
// salida trae además vínculos internos (linked, recurringOnly…) que el cliente no necesita.
const movementOut = z.object({
  id,
  date: z.iso.date(),
  description: z.string(),
  amount: z.number(),
  currency: z.string(),
  direction: z.enum(["debit", "credit"]),
  categoryId: id.nullable(),
  bucketId: id.nullable().optional(),
  status: z.string().optional(),
  isInternal: z.boolean().optional(),
  origin: z.string().optional(),
  creditKind: z.enum(CREDIT_KINDS).nullable().optional(),
  internalKind: z.enum(INTERNAL_KINDS).nullable().optional(),
})
const bucketOut = bucket.extend({ id })

export const reconciliationSkippedSchema = z.strictObject({
  rowIndex: z.int().nonnegative().optional(),
  reason: z.enum(["currency_without_bucket", "bucket_not_in_account"]),
  detail: z.string(),
})
export type ReconciliationSkipped = z.infer<typeof reconciliationSkippedSchema>

/** Salida de proponerConciliacion: `reconcileInput` va tal cual a previsualizar. */
export const reconciliationProposalSchema = z.strictObject({
  reconcileInput: bankReconciliationSchema,
  // Filas del documento que siguen tras descartar las anteriores al corte, con su índice original
  // (al que apuntan matched y ambiguous): la UI no tiene el documento cuando la extracción es del servidor.
  rows: z.array(statementRow.extend({ rowIndex: z.int().nonnegative() })),
  matched: z.array(
    z.strictObject({ rowIndex: z.int().nonnegative(), transactionId: id })
  ),
  ambiguous: z.array(
    z.strictObject({
      rowIndex: z.int().nonnegative(),
      // installment: se salda con pagar_cuota · reversal_without_charge: no hay cargo que anular
      // (se puede dar de alta igual) · multiple_candidates: más de un movimiento podría ser su par ·
      // card_payment: pago de tarjeta sin par, va por su flujo (sin alta).
      reason: z.enum([
        "installment",
        "card_payment",
        "reversal_without_charge",
        "multiple_candidates",
        "transfer_kind",
      ]),
      // Movimientos de la app que podrían ser su par (vacío en installment y sin cargo que anular).
      candidates: z.array(
        movementOut.pick({
          id: true,
          date: true,
          description: true,
          amount: true,
          currency: true,
          categoryId: true,
          origin: true,
          creditKind: true,
          internalKind: true,
        }).extend({
          recurringOnly: z.boolean().optional(),
          // En un reverso distingue el abono ya registrado del cargo a anular.
          direction: z.enum(["debit", "credit"]).optional(),
        })
      ),
      // El alta lista para cuando la persona dice «es otro movimiento»: con categoría, tipo y
      // distinctFrom hacia todos los candidatos. null en installment (se salda con pagar_cuota).
      addition: addition.nullable(),
      transferOptions: z.strictObject({
        reimbursement: addition,
        ownTransfer: addition.optional(),
        income: addition.optional(),
      }).optional(),
    })
  ),
  retentionNotices: z.array(z.object({ before: movementOut, evidence: z.string() })).optional(),
  skippedBeforeCutoff: z.int().nonnegative(),
  // Lo que no se puede conciliar en esta cuenta y queda fuera de reconcileInput (no bloquea aplicar):
  // currency_without_bucket: fila en una moneda sin cupo en la cuenta (USD en una corriente CLP) ·
  // bucket_not_in_account: saldo del documento para un cupo que la cuenta no tiene.
  skipped: z.array(reconciliationSkippedSchema),
})
export type ReconciliationProposal = z.infer<
  typeof reconciliationProposalSchema
>

/** Salida de previsualizar (dryRun true, con previewToken) y aplicar (dryRun false, con addedIds). */
export const reconciliationPreviewSchema = z.object({
  dryRun: z.boolean(),
  previewToken: z.string().length(64).optional(),
  snapshotAt: z.iso.datetime({ offset: true }),
  source: z.string(),
  beforeBuckets: z.array(bucketOut.extend({ asOf: z.string().nullable() })),
  projectedBuckets: z.array(bucketOut),
  corrections: z.array(
    z.object({
      before: movementOut,
      after: movementOut.extend({
        evidence: z.string(),
        recurringTemplateId: id.optional(),
        periodKey: id.optional(),
      }),
    })
  ),
  additions: z.array(
    addition.safeExtend({
      bucketId: id,
      reversedCharge: movementOut.pick({
        date: true, description: true, amount: true, currency: true,
      }).optional(),
      recurringTemplateId: id.optional(),
      periodKey: id.optional(),
    })
  ),
  retentions: z.array(z.object({ before: movementOut, evidence: z.string() })),
  replayedIds: z.array(id),
  inferredCash: z.array(movementOut.pick({
    id: true, description: true, date: true, amount: true, currency: true, direction: true,
  })).optional(),
  // Solo en tarjeta: cuotas card que vencen hasta el corte, para saldar con pagar_cuota.
  cuotasPendientes: z
    .array(
      z.object({
        planId: id,
        itemId: id,
        description: z.string(),
        index: z.int(),
        installmentsCount: z.int(),
        dueDate: z.iso.date(),
        amount: z.number(),
        currency,
      })
    )
    .optional(),
  addedIds: z.array(id).optional(),
  appliedAt: z.iso.datetime({ offset: true }).optional(),
  reconciledUntil: z.iso.datetime({ offset: true }).optional(),
})
export type ReconciliationPreview = z.infer<typeof reconciliationPreviewSchema>
