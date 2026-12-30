"use client"

import { useEffect, useId, useState } from "react"
import { useRouter } from "next/navigation"
import { useForm, useWatch, Controller } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { ChevronRight, HandCoins, Plus } from "lucide-react"
import { toast } from "sonner"
import { Input } from "@/components/ui/input"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { haptic } from "@/lib/haptics"
import { formatMoney } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import { classifyThirdPartySchema, spendThirdPartySchema, type ClassifyThirdPartyInput } from "@/lib/schemas/third-party-fund"
import { THIRD_PARTY_ACCOUNT_TYPES, THIRD_PARTY_KIND } from "@/arch/v1/domain/finance/third-party-fund.domain"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import type { AccountDTO, TransactionDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import type {
  MovementThirdPartyDTO,
  ThirdPartyFundDTO,
} from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"
import { FinanceField, MoneyFormInput } from "../finance-form-field"
import { Segmented } from "../segmented"
import { classifyMovement, getMovementFund, spendFund } from "./http"
import { VoidEntryModal } from "./void-entry-modal"

export function ThirdPartySection({
  tx,
  account,
  dirty,
  onSaved,
}: {
  tx: TransactionDTO
  account: AccountDTO | undefined
  dirty: boolean
  onSaved: () => void
}) {
  const router = useRouter()
  const spent = !!tx.paidByThirdParty
  const linked = tx.internalKind === THIRD_PARTY_KIND || spent
  const credit = tx.direction === "credit"
  const eligible =
    linked ||
    (!!account &&
      THIRD_PARTY_ACCOUNT_TYPES.includes(account.accountType) &&
      tx.status === "confirmed" &&
      !tx.isInternal &&
      !tx.installmentForecast &&
      tx.creditKind !== "reversal")
  const [data, setData] = useState<MovementThirdPartyDTO | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [choosing, setChoosing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const saveFirstId = useId()

  useEffect(() => {
    if (!eligible) return
    const controller = new AbortController()
    getMovementFund(tx.id, controller.signal)
      .then((d) => {
        setError(null)
        setData(d)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "No se pudo cargar el fondo.")
      })
    return () => controller.abort()
  }, [eligible, tx.id, retry])

  if (!eligible) return null
  const done = () => {
    onSaved()
    router.refresh()
  }

  const failure = error && (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 rounded-md bg-destructive-soft pl-3 text-callout text-destructive">
      <span className="min-w-0 flex-1 py-2">{error}</span>
      <button type="button" onClick={() => setRetry((r) => r + 1)} className="press min-h-11 rounded-md px-3 font-semibold">
        Reintentar
      </button>
    </div>
  )
  const saveFirst = dirty && (
    <p id={saveFirstId} className="text-caption text-ink-3">Guarda los cambios para continuar.</p>
  )

  if (linked)
    return (
      <section className="flex min-w-0 flex-col gap-2">
        <h3 className="text-title font-semibold">Fondo de terceros</h3>
        {failure ? failure : data?.linked ? (
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold wrap-anywhere">
                {spent ? "Pagado con plata de" : credit ? "Plata de" : "Devolución a"} {data.linked.fund.party}
              </p>
              <p className="text-callout text-ink-2 wrap-anywhere">{data.linked.fund.purpose}</p>
              <p className="text-caption text-ink-2 wrap-anywhere">Respaldo: {data.linked.entry.evidence}</p>
              {spent && (
                <p className="mt-1 text-callout">
                  Salieron de su fondo{" "}
                  <span className="font-semibold whitespace-nowrap">
                    {formatMoney(data.linked.entry.amount, data.linked.fund.currency)}
                  </span>
                </p>
              )}
              <p className="mt-1 text-callout">
                Queda por devolver{" "}
                <span className="font-semibold whitespace-nowrap">
                  {formatMoney(data.linked.fund.outstanding, data.linked.fund.currency)}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRemoving(true)}
              disabled={dirty}
              aria-describedby={dirty ? saveFirstId : undefined}
              className="press disabled:opacity-45 -mr-2 min-h-11 shrink-0 rounded-md px-3 text-callout font-semibold text-primary hover:bg-primary-soft"
            >
              Quitar
            </button>
          </div>
        ) : (
          <p className="text-callout text-ink-2">Cargando fondo…</p>
        )}
        <p className="text-caption text-ink-3">
          {spent
            ? "Esa parte no cuenta como gasto tuyo. El movimiento conserva su monto y su categoría."
            : credit ? "No cuenta como ingreso ni reembolso." : "No cuenta como gasto ni usa tus topes."}
        </p>
        {saveFirst}
        <VoidEntryModal
          entry={removing && data?.linked ? data.linked.entry : null}
          onOpenChange={setRemoving}
          onVoided={done}
        />
      </section>
    )

  if (failure)
    return (
      <section className="flex min-w-0 flex-col gap-2">
        <h3 className="text-callout font-semibold text-ink-2">Fondo de terceros</h3>
        {failure}
      </section>
    )
  if (!data || ((!credit || data.blocked) && !data.funds.length)) return null
  if (data.blocked)
    return (
      <section className="flex min-w-0 flex-col gap-2">
        <h3 className="text-callout font-semibold text-ink-2">Fondo de terceros</h3>
        <p className="text-caption text-ink-3">{data.blocked}.</p>
      </section>
    )
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="text-callout font-semibold text-ink-2">Fondo de terceros</h3>
      <button
        type="button"
        onClick={() => setChoosing(true)}
        disabled={dirty}
        aria-describedby={dirty ? saveFirstId : undefined}
        className="press disabled:opacity-45 -mx-3 flex min-h-12 items-center gap-3 rounded-lg px-3 text-left hover:bg-secondary"
      >
        <HandCoins aria-hidden className="size-5 shrink-0 text-ink-2" />
        <span className="min-w-0 flex-1 text-body">
          {credit ? "Es plata de otra persona" : "Salió de plata de otra persona"}
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
      </button>
      {saveFirst}
      {choosing && (
        <ClassifyModal
          tx={tx}
          options={data}
          onOpenChange={setChoosing}
          onSaved={done}
        />
      )}
    </section>
  )
}

const NEW = ""

type FundForm = Omit<ClassifyThirdPartyInput, "amount"> & { amount: number }

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

function suggestedFund(description: string, funds: ThirdPartyFundDTO[]) {
  const words = new Set(plain(description).split(/[^a-z0-9]+/))
  const named = funds.filter((f) => plain(f.party).split(/[^a-z0-9]+/).every((word) => words.has(word)))
  return named.length === 1 ? named[0].id : NEW
}

function ClassifyModal({
  tx,
  options: { funds, returnable = false, spendable },
  onOpenChange,
  onSaved,
}: {
  tx: TransactionDTO
  options: MovementThirdPartyDTO
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const formId = useId()
  const credit = tx.direction === "credit"
  const currency = tx.currency as CurrencyCode
  const suggested = suggestedFund(tx.description, funds)
  const [use, setUse] = useState<"spend" | "return">(returnable && (suggested || !spendable) ? "return" : "spend")
  const spending = !credit && use === "spend"
  const form = useForm<FundForm>({
    resolver: (values, context, options) => {
      const { fundId, party = "", purpose = "", evidence, amount } = values
      return (spending
        ? zodResolver(spendThirdPartySchema)({ fundId: fundId ?? "", amount, evidence }, context, options as never)
        : zodResolver(classifyThirdPartySchema)(
            fundId ? { fundId, evidence } : { party, purpose, evidence }, context, options as never
          )) as never
    },
    defaultValues: { fundId: suggested, party: "", purpose: "", evidence: "", amount: spendable },
  })
  const { errors, isSubmitting } = form.formState
  const [fundId, spendAmount] = useWatch({ control: form.control, name: ["fundId", "amount"] })
  const fund = funds.find((f) => f.id === fundId)
  const total = Math.abs(tx.amount)
  const max = Math.min(spendable, fund?.outstanding ?? spendable)
  const amount = spending ? Math.min(spendAmount, max) : total
  const after = (fund?.outstanding ?? 0) + (credit ? amount : -amount)
  const exceeds = !credit && !spending && !!fund && after < 0

  async function submit(input: FundForm) {
    try {
      const saved = spending
        ? await spendFund(tx.id, { fundId: input.fundId!, amount: Math.min(input.amount, max), evidence: input.evidence })
        : await classifyMovement(tx.id, input)
      haptic("success")
      toast.success(credit ? "Plata reservada" : spending ? "Gasto conectado" : "Devolución registrada", {
        description: `${saved.fund.party}: quedan ${formatMoney(saved.fund.outstanding, currency)} por devolver`,
      })
      onOpenChange(false)
      onSaved()
    } catch (e) {
      haptic("error")
      form.setError("root", { message: e instanceof Error ? e.message : "No se pudo guardar en el fondo." })
    }
  }

  const field = (name: "party" | "purpose" | "evidence", label: string, placeholder: string, hint?: string) => (
    <FinanceField id={`${formId}-${name}`} label={label} error={errors[name]?.message} hint={hint}>
      <Input
        id={`${formId}-${name}`}
        {...form.register(name)}
        placeholder={placeholder}
        aria-invalid={!!errors[name]}
        aria-describedby={errors[name] ? `${formId}-${name}-error` : hint ? `${formId}-${name}-hint` : undefined}
      />
    </FinanceField>
  )

  return (
    <ResponsiveModal
      open
      onOpenChange={onOpenChange}
      title={credit ? "¿De quién es esta plata?" : "¿Qué hiciste con esa plata?"}
      cancel={{ label: "Cancelar", disabled: isSubmitting, onClick: () => onOpenChange(false) }}
      primary={{
        label: credit ? "Reservar" : spending ? "Conectar gasto" : "Registrar devolución",
        form: formId,
        busy: isSubmitting,
        disabled: !credit && (!fund || exceeds),
      }}
    >
      <form id={formId} noValidate onSubmit={form.handleSubmit(submit)} className="flex flex-col gap-5">
        {errors.root && (
          <p role="alert" className="rounded-md bg-destructive-soft px-3 py-2 text-callout text-destructive">
            {errors.root.message}
          </p>
        )}
        {!credit && returnable && spendable > 0 && (
          <Segmented
            label="Qué hiciste con esa plata"
            value={use}
            onChange={setUse}
            disabled={isSubmitting}
            options={[
              { value: "return", label: "Se la devolví" },
              { value: "spend", label: "Pagué algo suyo" },
            ]}
            className="w-full"
          />
        )}
        {funds.length > 0 && (
          <Controller
            name="fundId"
            control={form.control}
            render={({ field: choice }) => (
              <div role="radiogroup" aria-label="Fondo" className="flex flex-col gap-2">
                {funds.map((f) => (
                  <Choice
                    key={f.id}
                    name={`${formId}-fund`}
                    checked={choice.value === f.id}
                    onSelect={() => choice.onChange(f.id)}
                    title={f.party}
                    detail={f.purpose}
                    value={formatMoney(f.outstanding, currency)}
                  />
                ))}
                {credit && (
                  <Choice
                    name={`${formId}-fund`}
                    checked={!choice.value}
                    onSelect={() => choice.onChange(NEW)}
                    title="Otro fondo"
                    icon={<Plus aria-hidden className="size-4" />}
                  />
                )}
              </div>
            )}
          />
        )}
        {credit && !fundId && (
          <>
            {field("party", "De quién es", "Ejemplo: Ana Rojas")}
            {field("purpose", "Para qué es", "Ejemplo: arreglo del techo")}
          </>
        )}
        {spending && fund && (
          <FinanceField
            id={`${formId}-amount`}
            label={`Monto que paga ${fund.party}`}
            error={errors.amount?.message}
            hint={`Hasta ${formatMoney(max, currency)}: lo que queda del gasto o del fondo, lo menor.`}
          >
            <Controller
              name="amount"
              control={form.control}
              render={({ field: money }) => (
                <MoneyFormInput
                  id={`${formId}-amount`}
                  currency={currency}
                  ref={money.ref}
                  value={amount}
                  onValueChange={(v) => money.onChange(Math.min(v, max))}
                  onBlur={money.onBlur}
                  aria-invalid={!!errors.amount}
                  aria-describedby={`${formId}-amount-${errors.amount ? "error" : "hint"}`}
                />
              )}
            />
          </FinanceField>
        )}
        {field("evidence", "Respaldo", "Ejemplo: comprobante de Ana del 3 de diciembre", credit ? "Cómo sabes de quién es. No escribas claves ni números de cuenta." : "Qué comprobante tienes. No escribas claves ni números de cuenta.")}
        {exceeds ? (
          <p role="alert" className="text-callout text-destructive">
            Este cargo es mayor que lo que queda por devolver a {fund.party}. Elige otro fondo o «Pagué algo suyo» para conectar una parte.
          </p>
        ) : (credit || fund) && (
          <p aria-live="polite" className="text-callout text-ink-2">
            Quedarán{" "}
            <span className="font-semibold whitespace-nowrap text-foreground">{formatMoney(after, currency)}</span> por
            devolver.{" "}
            {credit
              ? "Este abono deja de contar como ingreso."
              : spending
                ? `Tu gasto${tx.categoryName ? ` en ${tx.categoryName}` : ""} baja ${formatMoney(amount, currency)}.`
                : "Este cargo deja de contar como gasto."}
          </p>
        )}
      </form>
    </ResponsiveModal>
  )
}

function Choice({
  name,
  checked,
  onSelect,
  title,
  detail,
  value,
  icon,
}: {
  name: string
  checked: boolean
  onSelect: () => void
  title: string
  detail?: string
  value?: string
  icon?: React.ReactNode
}) {
  return (
    <label
      className={cn(
        "press flex min-h-14 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 has-focus-visible:ring-2 has-focus-visible:ring-ring",
        checked ? "border-primary bg-primary-soft" : "border-border hover:bg-secondary"
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="size-4 shrink-0 accent-primary" />
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block font-semibold wrap-anywhere">{title}</span>
        {detail && <span className="block text-callout text-ink-2 wrap-anywhere">{detail}</span>}
      </span>
      {value && (
        <span className="shrink-0 text-right whitespace-nowrap">
          <span className="block font-semibold tabular-nums">{value}</span>
          <span className="block text-caption text-ink-2">Por devolver</span>
        </span>
      )}
    </label>
  )
}
