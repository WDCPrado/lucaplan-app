"use client"

import { useEffect, useId, useState } from "react"
import { useRouter } from "next/navigation"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { ChevronRight, Plus } from "lucide-react"
import { toast } from "sonner"

import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { SearchInput } from "@/components/ui/search-input"
import { haptic } from "@/lib/haptics"
import { formatCLP, formatMoney } from "@/lib/finance-format"
import { Money, type CurrencyCode } from "@/arch/v1/domain/finance/money"
import {
  compareReimbursement,
  maxReimbursementCredit,
  REIMBURSABLE_CREDIT_KINDS,
  reimbursedExpense,
  suggestedReimbursementCredit,
} from "@/arch/v1/domain/finance/reimbursement.domain"
import type { TransactionDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { linkReimbursementSchema } from "@/lib/schemas/reimbursement"
import { FinanceField, MoneyFormInput } from "../finance-form-field"
import {
  linkReimbursement,
  listReimbursementCandidates,
  listReimbursements,
  unlinkReimbursement,
  type ReimbursementCandidate,
  type ReimbursementLink,
  type ReimbursementOptions,
} from "./http"

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CL", {
    day: "numeric",
    month: "short",
    timeZone: "UTC", // @db.Date es medianoche UTC
  })

const signed = (clp: number) => `${clp > 0 ? "+" : ""}${formatCLP(clp)}`

const rateText = (clpPerUsd: number) =>
  `$${clpPerUsd.toLocaleString("es-CL", { maximumFractionDigits: 2 })}`

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback)

export function ReimbursementSection({
  tx,
  onOpenRelated,
}: {
  tx: TransactionDTO
  onOpenRelated: (tx: TransactionDTO) => void
}) {
  const router = useRouter()
  const [links, setLinks] = useState<ReimbursementLink[]>([])
  // Sube con cada vínculo creado o deshecho: vuelve a leer aunque el DTO diga 0 vínculos.
  const [version, setVersion] = useState(0)
  const [picking, setPicking] = useState(false)
  const [undoing, setUndoing] = useState<string | null>(null)

  const isCredit = tx.direction === "credit"
  const linkable =
    tx.status === "confirmed" && !tx.isInternal &&
    (!isCredit || REIMBURSABLE_CREDIT_KINDS.includes(tx.creditKind ?? ""))
  const canLink = linkable && (isCredit || !!tx.categoryId)
  const txCurrency = tx.currency as CurrencyCode
  const linked = Money.of(
    links.reduce((sum, l) => sum + (isCredit ? (l.creditAmount ?? l.amount) : l.amount), 0),
    txCurrency
  ).toMajor()

  // Efecto genuino: leer de la API al abrir el movimiento (no hay render del servidor aquí).
  useEffect(() => {
    if (!tx.reimbursementCount && version === 0) return
    const controller = new AbortController()
    listReimbursements(tx.id, controller.signal)
      .then((l) => setLinks(l))
      .catch(() => {
        /* El modal sigue utilizable aunque falle la consulta de vínculos. */
      })
    return () => controller.abort()
  }, [tx.id, tx.reimbursementCount, version])

  async function undo(link: ReimbursementLink) {
    if (undoing) return
    setUndoing(link.id)
    try {
      await unlinkReimbursement(tx.id, link.id)
      haptic("success")
      toast.success("Vínculo deshecho")
      setLinks((ls) => ls.filter((l) => l.id !== link.id))
      setVersion((v) => v + 1)
      router.refresh()
    } catch (e) {
      haptic("error")
      toast.error(errorText(e, "No se pudo deshacer el vínculo."))
    } finally {
      setUndoing(null)
    }
  }

  if (!links.length && !linkable) return null

  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="text-callout font-semibold text-ink-2">Reembolso</h3>
      <div className="-mx-3 flex flex-col gap-1">
        {links.map((link) => (
          <div key={link.id} className="flex min-h-12 items-center gap-1">
            <button
              type="button"
              onClick={() => onOpenRelated(link.transaction)}
              className="press flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-secondary"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body">
                  {isCredit ? "Devuelve " : "Te devolvieron "}
                  <span className="font-semibold whitespace-nowrap">{formatMoney(
                    isCredit ? link.amount : (link.creditAmount ?? link.amount),
                    link.transaction.currency as CurrencyCode
                  )}</span>
                  {isCredit ? " de " : " con "}
                  <span className="break-words">{link.transaction.description}</span>
                </span>
                <span className="block text-caption text-ink-3">
                  {shortDate(link.transaction.date)}
                </span>
                {link.conversion && <ConversionNote link={link} expenseCurrency={(isCredit ? link.transaction : tx).currency as CurrencyCode} />}
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
            </button>
            <button
              type="button"
              onClick={() => undo(link)}
              disabled={undoing !== null}
              aria-busy={undoing === link.id || undefined}
              aria-label={`Deshacer vínculo con ${link.transaction.description}`}
              className="press flex min-h-11 shrink-0 items-center rounded-md px-3 text-callout font-semibold text-primary hover:bg-primary-soft disabled:opacity-45"
            >
              {undoing === link.id ? "Deshaciendo…" : "Deshacer"}
            </button>
          </div>
        ))}
        {canLink && linked < tx.amount && (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="press flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left hover:bg-secondary"
          >
            <Plus aria-hidden className="size-5 shrink-0 text-ink-2" />
            <span className="min-w-0 flex-1 text-body">
              {isCredit
                ? links.length ? "Vincular otro gasto" : "Es reembolso"
                : links.length ? "Vincular otro abono" : "Me lo devolvieron"}
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
          </button>
        )}
      </div>
      {linkable && !canLink && (
        <p className="text-caption text-ink-3">Asigna una categoría de gasto para vincular su devolución.</p>
      )}
      {canLink && !links.length && (
        <p className="text-caption text-ink-3">
          {isCredit
            ? "Si este abono te devuelve un gasto, vincúlalo: deja de contar como ingreso y el gasto baja."
            : "Elige el abono que recibiste, en pesos o en dólares: el gasto baja en su categoría."}
        </p>
      )}
      {canLink && (
        <ReimbursementPicker
          key={`${tx.id}-${version}`}
          transactionId={tx.id}
          isCredit={isCredit}
          open={picking}
          onOpenChange={setPicking}
          onLinked={() => {
            setPicking(false)
            setVersion((v) => v + 1)
            router.refresh()
          }}
        />
      )}
    </section>
  )
}

function ConversionNote({
  link,
  expenseCurrency,
}: {
  link: ReimbursementLink
  expenseCurrency: CurrencyCode
}) {
  const c = link.conversion
  if (!c) return null
  return (
    <span className="block text-caption text-ink-2">
      Cubre {formatMoney(link.amount, expenseCurrency)} ({formatCLP(c.expenseClp)}) con {formatCLP(c.creditClp)}, al dólar de {rateText(c.clpPerUsd)} del{" "}
      {shortDate(c.date)}.{" "}
      <span className="whitespace-nowrap">
        {c.expensePending > 0
          ? `Falta devolver ${formatMoney(c.expensePending, expenseCurrency)}`
          : `Diferencia ${signed(c.differenceClp)}`}
      </span>
    </span>
  )
}

function ReimbursementPicker({
  transactionId,
  isCredit,
  open,
  onOpenChange,
  onLinked,
}: {
  transactionId: string
  isCredit: boolean
  open: boolean
  onOpenChange: (o: boolean) => void
  onLinked: () => void
}) {
  const [data, setData] = useState<ReimbursementOptions | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [query, setQuery] = useState("")
  const [chosen, setChosen] = useState<ReimbursementCandidate | null>(null)
  const [saving, setSaving] = useState(false)
  const formId = useId()

  // Efecto genuino: leer candidatos al abrir el paso.
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    listReimbursementCandidates(transactionId, controller.signal)
      .then((d) => {
        setLoadError(null)
        setData(d)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setLoadError(errorText(e, "No se pudieron cargar los movimientos."))
      })
    return () => controller.abort()
  }, [open, transactionId, retry])

  const q = query.trim().toLowerCase()
  const candidates = (data?.candidates ?? []).filter(
    (c) => !q || c.description.toLowerCase().includes(q) || (c.categoryName ?? c.accountName)?.toLowerCase().includes(q)
  )

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(o) => {
        if (!o) setChosen(null)
        onOpenChange(o)
      }}
      title={chosen ? "¿Cuánto devuelve?" : isCredit ? "¿Qué gasto devuelve?" : "¿Qué abono recibiste?"}
      cancel={{
        label: chosen ? "Volver" : "Cancelar",
        disabled: saving,
        onClick: () => (chosen ? setChosen(null) : onOpenChange(false)),
      }}
      primary={
        chosen
          ? { label: saving ? "Vinculando…" : "Vincular reembolso", form: formId, busy: saving }
          : undefined
      }
    >
      <div className="flex flex-col">
        {chosen && data ? (
          <AmountForm
            formId={formId}
            transactionId={transactionId}
            isCredit={isCredit}
            source={data}
            candidate={chosen}
            onSavingChange={setSaving}
            onLinked={() => {
              setChosen(null)
              onLinked()
            }}
          />
        ) : (
          <>
            {loadError && (
              <div role="alert" className="mb-3 flex flex-wrap items-center gap-x-3 rounded-md bg-destructive-soft pl-3 text-callout text-destructive">
                <span className="min-w-0 flex-1 py-2">{loadError}</span>
                <button
                  type="button"
                  onClick={() => {
                    setLoadError(null)
                    setRetry((r) => r + 1)
                  }}
                  className="press min-h-11 rounded-md px-3 font-semibold"
                >
                  Reintentar
                </button>
              </div>
            )}
            {data && data.free > 0 && (
              <p className="pb-3 text-callout text-ink-2">
                {isCredit ? "Este abono tiene " : "A este gasto le faltan "}
                <span className="font-semibold whitespace-nowrap">{formatMoney(data.free, data.currency)}</span>
                {isCredit ? " por vincular. Elige el gasto que te devuelve." : " por devolver. Elige el abono que recibiste."}
              </p>
            )}
            <div className="mb-2">
              <SearchInput
                value={query}
                onValueChange={setQuery}
                placeholder={isCredit ? "Buscar gasto" : "Buscar abono"}
                aria-label={isCredit ? "Buscar gasto" : "Buscar abono"}
              />
            </div>
            {data === null ? (
              !loadError && (
                <p className="py-8 text-callout text-ink-2">
                  {isCredit ? "Buscando gastos…" : "Buscando abonos…"}
                </p>
              )
            ) : candidates.length === 0 ? (
              <p className="py-8 text-callout text-ink-2">
                {isCredit
                  ? q ? "Ningún gasto calza con la búsqueda." : "No hay gastos con saldo para devolver"
                  : q
                    ? "Ningún abono calza con la búsqueda."
                    : data.free <= 0
                      ? "Este gasto ya está devuelto por completo."
                      : "No hay abonos hasta 120 días después del gasto. Si ya lo recibiste, concilia la cartola de esa cuenta para que aparezca."}
              </p>
            ) : (
              <ul className="-mx-3 flex flex-col gap-1">
                {candidates.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setChosen(c)}
                      disabled={data.free <= 0 || c.clpPerUsd === null}
                      className="press flex min-h-14 w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-secondary disabled:opacity-45"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{c.description}</span>
                        <span className="block truncate text-callout text-ink-2">
                          {shortDate(c.date)}
                          {(c.categoryName ?? c.accountName) && (
                            <span className="ml-3">{c.categoryName ?? c.accountName}</span>
                          )}
                        </span>
                        {c.clpPerUsd === null && (
                          <span className="block text-caption text-ink-2">
                            Sin dólar observado para comparar. Reintenta más tarde.
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 flex-col items-end text-right whitespace-nowrap">
                        <span className="font-semibold">{formatMoney(c.amount, c.currency)}</span>
                        {c.free < c.amount && (
                          <span className="text-caption text-ink-3">
                            {isCredit ? "Por devolver" : "Por vincular"} {formatMoney(c.free, c.currency)}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </ResponsiveModal>
  )
}

function AmountForm({
  formId,
  transactionId,
  isCredit,
  source,
  candidate,
  onSavingChange,
  onLinked,
}: {
  formId: string
  transactionId: string
  isCredit: boolean
  source: ReimbursementOptions
  candidate: ReimbursementCandidate
  onSavingChange: (s: boolean) => void
  onLinked: () => void
}) {
  const fieldId = `reimbursement-amount-${candidate.id}`
  const sourceFree = Money.of(source.free, source.currency)
  const candidateFree = Money.of(candidate.free, candidate.currency)
  const [expenseFree, creditFree] = isCredit ? [candidateFree, sourceFree] : [sourceFree, candidateFree]
  const { currency } = creditFree
  const rate = candidate.clpPerUsd ?? 1
  const cap = maxReimbursementCredit(expenseFree, currency, rate)
  const max = (creditFree.compare(cap) < 0 ? creditFree : cap).toMajor()
  // El esquema compartido del POST más el tope del abono y del gasto elegidos.
  const schema = z.object({
    amount: linkReimbursementSchema.shape.amount.max(max, `No puede pasar de ${formatMoney(max, currency)}`),
  })
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { amount: suggestedReimbursementCredit(expenseFree, creditFree, rate).toMajor() },
  })
  const { errors } = form.formState
  const credit = Money.of(useWatch({ control: form.control, name: "amount" }), currency)
  const covered = candidate.clpPerUsd ? reimbursedExpense(expenseFree, credit, candidate.clpPerUsd) : null

  async function submit({ amount }: { amount: number }) {
    form.clearErrors("root")
    onSavingChange(true)
    try {
      await linkReimbursement(isCredit ? transactionId : candidate.id, {
        expenseId: isCredit ? candidate.id : transactionId,
        amount,
        currency,
      })
      haptic("success")
      toast.success("Reembolso vinculado", {
        description: `${formatMoney(amount, currency)} ${isCredit ? "de" : "con"} ${candidate.description}`,
      })
      onLinked()
    } catch (e) {
      haptic("error")
      form.setError("root", { message: errorText(e, "No se pudo vincular el reembolso.") })
    } finally {
      onSavingChange(false)
    }
  }

  return (
    <form id={formId} noValidate onSubmit={form.handleSubmit(submit)} className="flex flex-col gap-6">
      {errors.root && (
        <p role="alert" className="rounded-md bg-destructive-soft px-3 py-2 text-callout text-destructive">
          {errors.root.message}
        </p>
      )}
      <div className="rounded-lg bg-secondary px-4 py-3">
        <p className="truncate font-semibold">{candidate.description}</p>
        <p className="flex flex-wrap gap-x-3 text-callout text-ink-2">
          <span>{shortDate(candidate.date)}</span>
          {(candidate.categoryName ?? candidate.accountName) && (
            <span>{candidate.categoryName ?? candidate.accountName}</span>
          )}
          <span className="whitespace-nowrap">{formatMoney(candidate.amount, candidate.currency)}</span>
        </p>
      </div>
      <fieldset disabled={form.formState.isSubmitting} className="contents">
        <FinanceField
          id={fieldId}
          label={!candidate.clpPerUsd ? "Monto que devuelve" : currency === "CLP" ? "Pesos del abono que devuelven el gasto" : "Dólares del abono que devuelven el gasto"}
          required
          error={errors.amount?.message}
          hint={candidate.clpPerUsd
            ? `Hasta ${formatMoney(max, currency)}. El gasto y el abono conservan su moneda.`
            : `Hasta ${formatMoney(max, currency)}: lo que le queda al abono o al gasto, lo menor.`}
        >
          <Controller
            name="amount"
            control={form.control}
            render={({ field }) => (
              <MoneyFormInput
                id={fieldId}
                name={field.name}
                currency={currency}
                required
                ref={field.ref}
                value={field.value}
                // Bloquea al escribir: no deja pasar el tope del abono ni del gasto.
                onValueChange={(v) => field.onChange(Math.min(v, max))}
                onBlur={field.onBlur}
                aria-invalid={!!errors.amount}
                aria-describedby={`${fieldId}-${errors.amount ? "error" : "hint"}`}
              />
            )}
          />
        </FinanceField>
      </fieldset>
      {candidate.clpPerUsd && candidate.rateDate && covered?.isPositive && (
        <ConversionPreview
          covered={covered}
          credit={credit}
          pending={expenseFree.subtract(covered)}
          clpPerUsd={candidate.clpPerUsd}
          rateDate={candidate.rateDate}
        />
      )}
    </form>
  )
}

function ConversionPreview({
  covered,
  credit,
  pending,
  clpPerUsd,
  rateDate,
}: {
  covered: Money
  credit: Money
  pending: Money
  clpPerUsd: number
  rateDate: string
}) {
  const { expenseClp, creditClp, differenceClp } = compareReimbursement(covered, credit, clpPerUsd)
  const rows = [
    ["Baja del gasto", formatMoney(covered.toMajor(), covered.currency)],
    ["Equivale a", formatCLP(expenseClp)],
    ["Abono usado", credit.currency === "CLP"
      ? formatCLP(creditClp)
      : `${formatMoney(credit.toMajor(), credit.currency)} (${formatCLP(creditClp)})`],
    pending.isZero
      ? ["Diferencia", signed(differenceClp)]
      : ["Queda por devolver", formatMoney(pending.toMajor(), pending.currency)],
  ]
  return (
    <div className="flex flex-col gap-2">
      <p aria-live="polite" className="font-semibold">{pending.isZero ? "Reembolso total" : "Reembolso parcial"}</p>
      <dl className="flex flex-col gap-1 text-callout">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-ink-2">{label}</dt>
            <dd className="whitespace-nowrap tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-caption text-ink-3">
        Dólar de {rateText(clpPerUsd)} del {shortDate(rateDate)}, solo para comparar. La diferencia no cuenta como ingreso.
      </p>
    </div>
  )
}
