"use client"

import * as React from "react"
import { useId, useState } from "react"
import { useRouter } from "next/navigation"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { toast } from "sonner"
import { ArrowRight, Check, FileText } from "lucide-react"
import { ModalSection, ResponsiveModal } from "@/components/ui/responsive-modal"
import { Button } from "@/components/ui/button"
import { FinanceField } from "../finance-form-field"
import { IconTile } from "../blocks"
import { formatMoney, formatShortDateHeader } from "@/lib/finance-format"
import { todayKey } from "@/arch/shared/today"
import { haptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import {
  applyReconciliation,
  isStalePreview,
  previewReconciliation,
  readStatement,
  type ReconcileInput,
  type ReconciliationPreview,
  type ReconciliationProposal,
} from "./http"
import {
  additionDetail,
  correctionDetail,
  decisionOptions,
  firstDecisions,
  needsDecision,
  withDecisions,
  type Decisions,
} from "./statement-decisions"

const MAX_BYTES = 10 * 1024 * 1024
const ACCEPT = ".pdf,.xls,.xlsx,.csv"
const fileSchema = z.object({
  file: z
    .custom<File | null>()
    .refine((f): f is File => f instanceof File, "Elige la cartola")
    .refine((f) => !f || f.size <= MAX_BYTES, "El archivo pesa más de 10 MB")
    .refine(
      (f) => !f || /\.(pdf|xlsx?|csv)$/i.test(f.name),
      "Solo PDF, XLS, XLSX o CSV"
    ),
})

const initialDecisions: Decisions = { rows: {}, kept: new Map() }
type ReviewState = {
  requestId: number
  preview: ReconciliationPreview
  input: ReconcileInput | null
  retentions: ReconciliationPreview["retentions"]
}
type Ambiguous = ReconciliationProposal["ambiguous"][number]

export function snapshotLabel(iso: string) {
  return new Date(iso).toLocaleString("es-CL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

const money = (amount: number, currency: string) =>
  formatMoney(amount, currency as CurrencyCode)

type Read = ReconciliationProposal
type Row = Read["rows"][number]
type Bucket = ReconciliationPreview["projectedBuckets"][number]

type ModalProps = {
  accountId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ReconcileStatementModal(props: ModalProps) {
  return <StatementSession key={props.accountId} {...props} />
}

function StatementSession({ accountId, open, onOpenChange }: ModalProps) {
  const router = useRouter()
  const formId = `statement-${useId()}`
  const fieldId = `${formId}-file`
  const form = useForm({
    resolver: zodResolver(fileSchema),
    defaultValues: { file: null },
  })
  const { errors, isSubmitting } = form.formState
  const [read, setRead] = useState<Read | null>(null)
  const [review, setReview] = useState<ReviewState | null>(null)
  const [decisions, setDecisions] = useState(initialDecisions)
  const request = React.useRef(0)
  React.useEffect(
    () => () => {
      request.current++
    },
    []
  )
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null)
  const [error, setError] = useState<string | null>(null)

  function reset() {
    request.current++
    form.reset()
    setRead(null)
    setReview(null)
    setDecisions(initialDecisions)
    setBusy(null)
    setError(null)
  }
  function close() {
    reset()
    onOpenChange(false)
  }
  const fail = (e: unknown, fallback: string) => {
    haptic("error")
    if (isStalePreview(e)) {
      // Una corrección de la propuesta anterior podría reponer datos ya editados.
      reset()
      setError(
        "La cuenta cambió. Vuelve a leer la cartola para revisar los cambios."
      )
      return
    }
    setError(e instanceof Error ? e.message : fallback)
  }

  async function readFile({ file }: { file: File | null }) {
    if (!file) return
    setError(null)
    const id = ++request.current
    let next: Read
    let initial: Decisions
    try {
      next = await readStatement(accountId, file)
      initial = firstDecisions(next)
    } catch (e) {
      if (id === request.current) fail(e, "No se pudo leer la cartola")
      return
    }
    if (id !== request.current) return
    // Conserva la lectura para reintentar la vista previa salvo si cambió la cuenta.
    setRead(next)
    await runPreview(next, initial)
  }

  async function runPreview(proposal: Read, next: Decisions) {
    const id = ++request.current
    setDecisions(next)
    // La entrada anterior queda invalidada incluso si falla el nuevo cálculo.
    setReview((current) => current && { ...current, input: null })
    setBusy("preview")
    setError(null)
    try {
      const input = withDecisions(proposal, next)
      const preview = await previewReconciliation(accountId, input)
      if (id !== request.current) return
      if (!preview.previewToken)
        throw new Error("Falta la confirmación de la vista previa. Reintenta.")
      // Los avisos conservados desaparecen de la respuesta. Mantenerlos en su lugar
      // permite volver a marcarlos y conserva el foco del botón.
      const updated = new Map(preview.retentions.map((r) => [r.before.id, r]))
      const retentions = review
        ? review.retentions.map((r) => updated.get(r.before.id) ?? r)
        : (proposal.retentionNotices ?? preview.retentions)
      setReview({ requestId: id, input, preview, retentions })
    } catch (e) {
      if (id === request.current) fail(e, "No se pudo previsualizar")
    } finally {
      if (id === request.current) setBusy(null)
    }
  }

  function decide(rowIndex: number, value: string) {
    if (read && busy === null)
      void runPreview(read, {
        ...decisions,
        rows: { ...decisions.rows, [rowIndex]: value },
      })
  }

  function toggleRetention(id: string, date: string) {
    if (!read || busy !== null) return
    const kept = new Map(decisions.kept)
    if (kept.has(id)) kept.delete(id)
    else kept.set(id, date)
    void runPreview(read, { ...decisions, kept })
  }

  async function apply() {
    if (
      !read ||
      !review?.input ||
      !review.preview.previewToken ||
      busy ||
      pending ||
      review.requestId !== request.current
    )
      return
    const id = ++request.current
    setBusy("apply")
    setError(null)
    try {
      const applied = await applyReconciliation(
        accountId,
        review.input,
        review.preview.previewToken
      )
      if (id !== request.current) return
      haptic("success")
      toast.success(
        `Conciliada hasta ${snapshotLabel(applied.reconciledUntil ?? review.preview.snapshotAt)}`,
        {
          description: summary(applied),
        }
      )
      close()
      router.refresh()
    } catch (e) {
      if (id !== request.current) return
      setBusy(null)
      if (!isStalePreview(e)) setReview({ ...review, requestId: id })
      fail(e, "No se pudo aplicar la conciliación")
    }
  }

  const pending = read
    ? read.ambiguous.filter(
        (a) => needsDecision(a) && decisions.rows[a.rowIndex] === undefined
      ).length
    : 0

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      title="Conciliar cartola"
      className={read ? undefined : "sm:max-w-md"}
      dismissible={busy === null && !isSubmitting}
      cancel={{
        label: "Cancelar",
        disabled: busy !== null || isSubmitting,
        onClick: close,
      }}
      primary={
        review?.input
          ? {
              label: busy === "apply" ? "Aplicando…" : "Aplicar",
              onClick: apply,
              busy: busy === "apply",
              disabled: busy !== null || pending > 0,
            }
          : read
            ? {
                label: busy === "preview" ? "Calculando…" : "Reintentar",
                plain: true,
                onClick: () => void runPreview(read, decisions),
                busy: busy === "preview",
                disabled: busy !== null,
              }
            : {
                label: isSubmitting ? "Leyendo…" : "Leer cartola",
                plain: true,
                form: formId,
                busy: isSubmitting,
              }
      }
    >
      <div className="flex flex-col gap-6" aria-busy={busy === "preview"}>
        {error && (
          <p
            role="alert"
            className="rounded-md bg-destructive-soft px-3 py-2.5 text-callout text-destructive"
          >
            {error}
          </p>
        )}
        {read &&
          !review &&
          (busy === "preview" ? (
            <p
              role="status"
              className="rounded-md bg-secondary px-3 py-3 text-callout text-ink-2"
            >
              Cartola leída. Preparando la propuesta…
            </p>
          ) : (
            <Button variant="secondary" onClick={reset}>
              Elegir otra cartola
            </Button>
          ))}
        {!read ? (
          <form
            id={formId}
            onSubmit={(event) => void form.handleSubmit(readFile)(event)}
            className="flex flex-col gap-4"
          >
            <FinanceField
              id={fieldId}
              label="Cartola del banco"
              error={errors.file?.message}
              hint="PDF, XLS, XLSX o CSV de hasta 10 MB. Lo anterior a la última conciliación no se vuelve a procesar. El archivo no se guarda."
            >
              <Controller
                name="file"
                control={form.control}
                render={({ field }) => (
                  <label
                    htmlFor={fieldId}
                    className={cn(
                      "sheet-group press flex min-h-14 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 focus-within:outline-2 focus-within:outline-ring hover:bg-surface-3",
                      errors.file && "outline-2 outline-destructive"
                    )}
                  >
                    <IconTile>
                      <FileText aria-hidden />
                    </IconTile>
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        field.value
                          ? "font-semibold"
                          : "font-semibold text-primary"
                      )}
                    >
                      {field.value?.name ?? "Elegir archivo"}
                    </span>
                    {field.value && (
                      <span className="shrink-0 text-caption whitespace-nowrap text-ink-3">
                        {(field.value.size / 1024 / 1024).toFixed(1)} MB
                      </span>
                    )}
                    <input
                      id={fieldId}
                      ref={field.ref}
                      name={field.name}
                      type="file"
                      accept={ACCEPT}
                      className="sr-only"
                      disabled={isSubmitting}
                      aria-invalid={!!errors.file}
                      aria-describedby={`${fieldId}-${errors.file ? "error" : "hint"}`}
                      onBlur={field.onBlur}
                      onChange={(e) =>
                        field.onChange(e.target.files?.[0] ?? null)
                      }
                    />
                  </label>
                )}
              />
            </FinanceField>
          </form>
        ) : (
          <Review
            read={read}
            pending={pending}
            preview={
              review && (review.input || busy === "preview")
                ? review.preview
                : null
            }
            retentions={review?.retentions ?? read.retentionNotices ?? []}
            decisions={decisions}
            onToggleRetention={toggleRetention}
            disabled={busy !== null}
            onDecide={decide}
          />
        )}
      </div>
    </ResponsiveModal>
  )
}

// Título de sección con cuántas filas trae, en tinta 3: se lee el tamaño de cada grupo sin contarlo.
function CountTitle({ label, count }: { label: string; count: number }) {
  return (
    <span className="flex items-baseline gap-2">
      {label}
      <span className="font-normal text-ink-3 tabular-nums">{count}</span>
    </span>
  )
}

function summary(p: ReconciliationPreview) {
  const parts = [
    [p.additions.length, "agregado", "agregados"],
    [p.corrections.length, "corregido", "corregidos"],
    [p.retentions.length, "retención anulada", "retenciones anuladas"],
    [
      p.additions.filter((a) => a.reversalOfId).length,
      "cargo anulado por reverso",
      "cargos anulados por reversos",
    ],
  ] as const
  return (
    parts
      .filter(([n]) => n > 0)
      .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
      .join(", ") || "Sin cambios en los movimientos"
  )
}

function Review({
  read: proposal,
  pending,
  preview,
  retentions,
  decisions,
  disabled,
  onDecide,
  onToggleRetention,
}: {
  read: Read
  pending: number
  preview: ReconciliationPreview | null
  retentions: ReviewState["retentions"]
  decisions: Decisions
  disabled: boolean
  onDecide: (rowIndex: number, value: string) => void
  onToggleRetention: (id: string, date: string) => void
}) {
  const choices = proposal.ambiguous.filter(needsDecision)
  const assigned = new Set(Object.values(decisions.rows))
  const outside = proposal.ambiguous.filter((a) => !needsDecision(a))
  const skipped = proposal.skipped ?? []
  return (
    <>
      {preview && (
        <ModalSection
          title="Saldos"
          footer={`Al corte del ${snapshotLabel(preview.snapshotAt).replace(/\.$/, "")}.${
            proposal.skippedBeforeCutoff === 1
              ? " 1 fila anterior ya estaba conciliada."
              : proposal.skippedBeforeCutoff > 1
                ? ` ${proposal.skippedBeforeCutoff} filas anteriores ya estaban conciliadas.`
                : ""
          }`}
        >
          {preview.projectedBuckets.map((after) => (
            <BucketRow
              key={after.kind}
              before={preview.beforeBuckets.find((b) => b.kind === after.kind)}
              after={after}
            />
          ))}
        </ModalSection>
      )}

      {!!preview?.inferredCash?.length && (
        <ModalSection
          title="Movimientos fuera del corte"
          footer="Estos movimientos no tenían caja asignada. Se incluyen una sola vez en la proyección de tu cuenta corriente. Si la cartola ya los incluye, revisa las coincidencias o usa una cartola más reciente."
        >
          {preview.inferredCash.map((m) => (
            <MovementLine
              key={m.id}
              date={m.date}
              description={m.description}
              tag="Se conserva en la cuenta corriente"
              amount={money(m.amount, m.currency)}
              credit={m.direction === "credit"}
            />
          ))}
        </ModalSection>
      )}

      {choices.length > 0 && (
        <ModalSection
          title={
            <CountTitle
              label={pending ? "Por decidir" : "Decisiones"}
              count={pending || choices.length}
            />
          }
          footer={
            pending
              ? "Elige una opción en cada fila pendiente para poder aplicar."
              : "Puedes cambiar tus decisiones antes de aplicar."
          }
        >
          {choices.map((a) => (
            <AmbiguousRow
              key={a.rowIndex}
              item={a}
              row={proposal.rows.find((r) => r.rowIndex === a.rowIndex)}
              value={decisions.rows[a.rowIndex]}
              assigned={assigned}
              cutoffDay={todayKey(new Date(proposal.reconcileInput.snapshotAt))}
              disabled={disabled}
              onDecide={(v) => onDecide(a.rowIndex, v)}
            />
          ))}
        </ModalSection>
      )}

      {outside.length + skipped.length > 0 && (
        <ModalSection
          title={
            <CountTitle
              label="Quedan fuera"
              count={outside.length + skipped.length}
            />
          }
          footer="Puedes aplicar el resto de la cartola."
        >
          {outside.map((a) => {
            const row = proposal.rows.find((r) => r.rowIndex === a.rowIndex)
            if (!row) return null
            return (
              <MovementLine
                key={a.rowIndex}
                date={row.date}
                description={row.description}
                tag={
                  a.reason === "installment"
                    ? "Revisa la cuota en su plan. El importe se mantiene."
                    : a.reason === "card_payment"
                      ? "Revisa el pago en la tarjeta"
                      : "Sin opciones para conciliar en esta cartola"
                }
                amount={money(row.amount, row.currency)}
                credit={row.direction === "credit"}
              />
            )
          })}
          {skipped.map((s, i) => {
            const row = proposal.rows.find((r) => r.rowIndex === s.rowIndex)
            return row ? (
              <MovementLine
                key={i}
                date={row.date}
                description={row.description}
                tag={s.detail}
                amount={money(row.amount, row.currency)}
                credit={row.direction === "credit"}
              />
            ) : (
              <p key={i} className="px-4 py-3 text-body">
                {s.detail}
              </p>
            )
          })}
        </ModalSection>
      )}

      {preview && preview.additions.length > 0 && (
        <ModalSection
          title={
            <CountTitle label="Se agregan" count={preview.additions.length} />
          }
        >
          {preview.additions.map((a, i) => (
            <MovementLine
              key={i}
              date={a.date}
              description={a.description}
              tag={additionDetail(a)}
              amount={money(a.amount, a.currency)}
              credit={a.direction === "credit"}
            />
          ))}
        </ModalSection>
      )}

      {preview && preview.corrections.length > 0 && (
        <ModalSection
          title={
            <CountTitle
              label="Se corrigen"
              count={preview.corrections.length}
            />
          }
        >
          {preview.corrections.map(({ before, after }) => (
            <MovementLine
              key={after.id}
              date={after.date}
              description={after.description}
              tag={correctionDetail({ before, after })}
              amount={
                <span className="inline-flex flex-wrap items-center justify-end gap-x-1.5">
                  <span className="text-muted-foreground line-through">
                    {money(before.amount, before.currency)}
                  </span>
                  <ArrowRight
                    aria-label="pasa a"
                    className="size-3.5 text-muted-foreground"
                  />
                  <span>{money(after.amount, after.currency)}</span>
                </span>
              }
            />
          ))}
        </ModalSection>
      )}

      {retentions.length > 0 && (
        <ModalSection
          title={
            <CountTitle
              label="Avisos sin movimiento en la cartola"
              count={retentions.length}
            />
          }
          footer="Se conservan por defecto. Marca como retención solo un aviso que el banco no cobró."
        >
          {retentions.map(({ before }) => {
            const kept = decisions.kept.has(before.id)
            const action = kept ? "Marcar como retención" : "Conservar"
            return (
              <div
                key={before.id}
                className="flex flex-col pb-1 sm:flex-row sm:items-center sm:pr-2 sm:pb-0"
              >
                <MovementLine
                  date={before.date}
                  description={before.description}
                  tag={kept ? "Se conserva" : "Se anula la retención"}
                  amount={
                    <span
                      className={cn(
                        !kept && "text-muted-foreground line-through"
                      )}
                    >
                      {before.direction === "credit" && "+"}
                      {money(before.amount, before.currency)}
                    </span>
                  }
                />
                <Button
                  type="button"
                  variant="link"
                  aria-disabled={disabled || undefined}
                  aria-label={`${action}, ${before.description}, ${formatShortDateHeader(before.date)}, ${money(before.amount, before.currency)}`}
                  onClick={() =>
                    !disabled && onToggleRetention(before.id, before.date)
                  }
                  className="mx-2 min-h-11 self-end px-2 text-callout aria-disabled:opacity-60 sm:mx-0 sm:self-center"
                >
                  {action}
                </Button>
              </div>
            )
          })}
        </ModalSection>
      )}

      {preview &&
        preview.additions.length +
          preview.corrections.length +
          retentions.length ===
          0 &&
        !preview.inferredCash?.length &&
        proposal.ambiguous.length === 0 &&
        skipped.length === 0 && (
          <p
            role="status"
            className="rounded-md bg-primary-soft px-3 py-3 text-callout text-primary"
          >
            Los movimientos ya coinciden con la cartola. Aplicar deja la cuenta
            conciliada hasta este corte.
          </p>
        )}
    </>
  )
}

const BUCKET_LABEL: Record<Bucket["kind"], string> = {
  cash: "Caja",
  overdraft: "Línea de crédito usada",
  credit_national: "Cupo nacional disponible",
  credit_international: "Cupo internacional disponible",
}

// Cada bucket en su moneda: caja = disponible; línea = usado de total; cupos = disponible de total.
function bucketValue(b: Bucket) {
  if (b.kind === "cash") return money(b.available, b.currency)
  if (b.kind === "overdraft") return money(b.used, b.currency)
  return money(b.available, b.currency)
}

function BucketRow({ before, after }: { before?: Bucket; after: Bucket }) {
  const changed = !before || bucketValue(before) !== bucketValue(after)
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
      <span className="text-ink-2">{BUCKET_LABEL[after.kind]}</span>
      <span className="ml-auto flex flex-wrap items-center justify-end gap-x-1.5 whitespace-nowrap tabular-nums">
        {before && changed && (
          <>
            <span className="text-muted-foreground">{bucketValue(before)}</span>
            <ArrowRight
              aria-label="pasa a"
              className="size-3.5 text-muted-foreground"
            />
          </>
        )}
        <span className="font-semibold">{bucketValue(after)}</span>
        {after.kind !== "cash" && (
          <span className="text-muted-foreground">
            de {money(after.limit, after.currency)}
          </span>
        )}
      </span>
    </div>
  )
}

function MovementLine({
  date,
  description,
  tag,
  amount,
  credit,
}: {
  date: string
  description: string
  tag?: string
  amount: React.ReactNode
  credit?: boolean
}) {
  return (
    <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{description}</p>
        <p className="text-callout wrap-anywhere text-ink-2">
          {formatShortDateHeader(date)}
          {tag && <span className="ml-3">{tag}</span>}
        </p>
      </div>
      <span
        className={cn(
          "shrink-0 text-right font-semibold whitespace-nowrap tabular-nums",
          credit && "text-success"
        )}
      >
        {credit && typeof amount === "string" ? `+${amount}` : amount}
      </span>
    </div>
  )
}

function AmbiguousRow({
  item,
  row,
  value,
  assigned,
  cutoffDay,
  disabled,
  onDecide,
}: {
  item: Ambiguous
  row: Row | undefined
  value: string | undefined
  assigned: ReadonlySet<string>
  cutoffDay: string
  disabled: boolean
  onDecide: (value: string) => void
}) {
  if (!row) return null
  const options = decisionOptions(item, value, assigned, cutoffDay)
  const hint =
    item.reason === "transfer_kind"
      ? "¿A qué corresponde esta transferencia?"
      : item.reason === "multiple_candidates"
        ? item.candidates.length > 0
          ? "¿Con qué movimiento coincide?"
          : "Sin coincidencia segura. Confirma si es un movimiento nuevo."
        : "Reverso sin cargo que anular"
  return (
    <div role="group" aria-label={row.description} className="py-1">
      <MovementLine
        date={row.date}
        description={row.description}
        tag={hint}
        amount={money(row.amount, row.currency)}
        credit={row.direction === "credit"}
      />
      {/* Cada botón pide otra vista previa. aria-disabled conserva el foco mientras llega. */}
      <div className="flex flex-col gap-1 px-2 pb-2">
        {options.map((o) => {
          const selected = value === o.value
          const taken = o.taken
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={selected}
              aria-disabled={disabled || taken || undefined}
              onClick={() => !disabled && !taken && onDecide(o.value)}
              className={cn(
                "press flex min-h-11 items-center gap-3 rounded-md px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-60",
                selected ? "bg-primary-soft text-primary" : "hover:bg-surface-3"
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{o.label}</span>
                <span
                  className={cn(
                    "block text-caption",
                    selected ? "text-primary" : "text-ink-3"
                  )}
                >
                  {o.detail}
                  {taken && <span className="block">Ya elegido en otra fila</span>}
                </span>
              </span>
              {/* La elegida lleva su marca además del tono. */}
              {selected && (
                <Check
                  aria-hidden
                  className="size-4 shrink-0"
                  strokeWidth={2.5}
                />
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
