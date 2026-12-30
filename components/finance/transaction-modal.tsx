"use client"

import * as React from "react"
import { useId, useState } from "react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import {
  transactionEditFormSchema,
  type TransactionUpdateFormValues,
} from "@/lib/finance-form-schemas"
import {
  FinanceField,
  MoneyFormInput,
  financeResponseError,
} from "./finance-form-field"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ChevronRight,
  CircleDashed,
  CreditCard,
  PauseCircle,
  PlayCircle,
  Repeat,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"
import {
  ModalActions,
  ModalDangerRow,
  ModalDataRow,
  ModalSection,
  ResponsiveModal,
  modalActionRow,
  type ModalHero,
} from "@/components/ui/responsive-modal"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { DatePicker } from "./date-picker"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { haptic } from "@/lib/haptics"
import { CorrectionLearnStep } from "./correction-learn-step"
import { RecurringModal } from "./recurring-modal"
import { InstallmentModal } from "./installment-modal"
import { AssignToInstallmentModal } from "./assign-to-installment-modal"
import { CategoryIcon } from "./category-icons"
import { Segmented } from "./segmented"
import { categoryAmounts } from "@/lib/plan-bars"
import { ProgressBar } from "./blocks"
import { usePeriodClosed } from "./movement-icon"
import { spendingColors } from "@/lib/spending-colors"
import { ReimbursementSection } from "./reimbursements/reimbursement-section"
import { IncomeSourceLink } from "./income-sources/income-source-link"
import { ThirdPartySection } from "./third-party/third-party-section"
import { THIRD_PARTY_KIND } from "@/arch/v1/domain/finance/third-party-fund.domain"
import {
  categoryUsageLine,
  formatCLP,
  formatMoney,
  movementTitle,
} from "@/lib/finance-format"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import type { Direction } from "@/arch/v1/domain/finance/finance.domain"
import type {
  AccountDTO,
  TransactionDTO,
  CategoryDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

function accountLabel(account: AccountDTO) {
  const bank = account.bankName || account.name
  if (account.cardLast4) return `${bank} •••• ${account.cardLast4}`
  return bank === account.name ? bank : `${bank} (${account.name})`
}

const STATUS_LABEL: Record<string, string> = {
  confirmed: "Confirmado",
  pending: "Pendiente",
  committed: "Por cobrar",
  reversed: "Reversado",
  duplicated: "Duplicado",
}

const deleteCopy = (income: boolean) => ({
  title: income ? "¿Eliminar este ingreso?" : "¿Eliminar este gasto?",
  description: income
    ? "El monto se descontará del saldo de la cuenta."
    : "El saldo de la cuenta aumentará por el monto del gasto.",
})

const fullDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CL", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })

export function savedFirst(
  list: CategoryDTO[],
  savedId: string | null
): CategoryDTO[] {
  const saved = savedId ? list.find((c) => c.id === savedId) : undefined
  return saved ? [saved, ...list.filter((c) => c.id !== saved.id)] : list
}

function CategoryBudgetLine({
  category,
}: {
  category: CategoryDTO | undefined
}) {
  const closed = usePeriodClosed()
  const line = category ? categoryUsageLine(category) : null
  if (!category || !line) return null
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-callout">
        <span className="min-w-0 truncate text-ink-2">
          {category.name} este mes
        </span>
        <span
          className={cn(
            "tabular ml-auto text-right font-semibold",
            line.color && spendingColors(category.used, category.limit).text
          )}
        >
          {line.text}
        </span>
      </div>
      {line.color && (
        <ProgressBar
          spending
          committed={categoryAmounts(category, closed).reserved}
          value={category.used}
          max={category.limit}
          label={`Gastado de ${category.name} este mes`}
        />
      )}
    </div>
  )
}

function movementHero(tx: TransactionDTO, account: AccountDTO | undefined): ModalHero {
  const income = tx.direction === "credit"
  const status =
    tx.status === "pending" && (tx.recurringTemplateId || tx.installmentForecast)
      ? "committed"
      : tx.status
  const amount =
    tx.currency === "CLP"
      ? formatCLP(Math.abs(tx.amount))
      : formatMoney(Math.abs(tx.amount), tx.currency as CurrencyCode)
  return {
    label: movementTitle(tx.description),
    amount: `${income ? "+" : "−"}${amount}`,
    tone: income && tx.internalKind !== THIRD_PARTY_KIND ? "remaining" : "plain",
    note: (
      <>
        {tx.amountClp != null && (
          <span className="block">≈ {formatCLP(Math.abs(tx.amountClp))} al dólar del día</span>
        )}
        <span className="block first-letter:uppercase">{fullDate(tx.date)}</span>
        {account && <span className="block">{accountLabel(account)}</span>}
        <span className="mt-1 flex flex-wrap gap-x-3 font-semibold text-foreground">
          {status !== "confirmed" && <span>{STATUS_LABEL[status] ?? tx.status}</span>}
          {tx.isInternal && <span>{tx.internalKind === THIRD_PARTY_KIND ? "Fondo de terceros" : "Ajuste de saldo"}</span>}
        </span>
      </>
    ),
  }
}

function parseInstallmentNumber(description: string): number | null {
  const m = description.match(/cuota\s+(\d{1,3})\b/i)
  return m ? Number(m[1]) : null
}

export { DatePicker, toISODate } from "./date-picker"

export function TransactionModal({
  tx,
  categories,
  accounts,
  onOpenChange,
}: {
  tx: TransactionDTO | null
  categories: CategoryDTO[]
  accounts: AccountDTO[]
  onOpenChange: (o: boolean) => void
}) {
  const [related, setRelated] = useState<{ forId: string; tx: TransactionDTO } | null>(null)
  if (related && related.forId !== tx?.id) setRelated(null)
  const relatedTx = related && related.forId === tx?.id ? related.tx : null
  const setRelatedTx = (next: TransactionDTO) => tx && setRelated({ forId: tx.id, tx: next })
  const activeTx = relatedTx ?? tx
  const account = activeTx ? accounts.find(a => a.id === activeTx.accountId) : undefined
  const links = (dirty: boolean) => activeTx && (
    <>
      <ReimbursementSection key={activeTx.id} tx={activeTx} onOpenRelated={setRelatedTx} />
      <div className="empty:hidden">
        <IncomeSourceLink key={activeTx.id} tx={activeTx} />
      </div>
      <ThirdPartySection
        key={`fondo-${activeTx.id}`}
        tx={activeTx}
        account={account}
        dirty={dirty}
        onSaved={() => onOpenChange(false)}
      />
    </>
  )
  const inFund = activeTx?.internalKind === THIRD_PARTY_KIND
  return (
    <ResponsiveModal
      open={tx !== null}
      onOpenChange={onOpenChange}
      title={inFund ? "Movimiento" : activeTx?.editable ? "Editar movimiento" : "Movimiento del banco"}
      hero={activeTx ? movementHero(activeTx, account) : undefined}
    >
      {activeTx && (inFund ? (
        <div className="flex flex-col gap-6">
          <dl>
            <ModalDataRow label="Descripción" value={activeTx.description} />
          </dl>
          {links(false)}
        </div>
      ) : activeTx.editable ? (
        <EditForm key={activeTx.id} tx={activeTx} account={account} accounts={accounts} categories={categories} links={links} onClose={() => onOpenChange(false)} />
      ) : (
        <ConnectedDetail key={activeTx.id} tx={activeTx} account={account} accounts={accounts} categories={categories} links={links} onClose={() => onOpenChange(false)} />
      ))}
    </ResponsiveModal>
  )
}

function EditForm({
  tx,
  account,
  accounts,
  categories,
  links,
  onClose,
}: {
  tx: TransactionDTO
  account: AccountDTO | undefined
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  links: (dirty: boolean) => React.ReactNode
  onClose: () => void
}) {
  const router = useRouter()
  const instanceId = useId()
  const [apiError, setApiError] = useState<string | null>(null)
  const form = useForm<TransactionUpdateFormValues>({
    resolver: zodResolver(transactionEditFormSchema),
    defaultValues: {
      description: tx.description,
      direction: tx.direction === "credit" ? "credit" : "debit",
      categoryId: tx.categoryId,
      date: tx.date.slice(0, 10),
      amount: Math.abs(tx.amount),
    },
  })
  const [direction, categoryId] = useWatch({
    control: form.control,
    name: ["direction", "categoryId"],
  })
  const setCategoryId = (value: string | null) =>
    form.setValue("categoryId", value, { shouldDirty: true })
  const [busy, setBusy] = useState<null | "save" | "delete">(null)
  const isInstallment = !!tx.installmentItemId
  const [makeRecurring, setMakeRecurring] = useState(false)
  const [makeInstallments, setMakeInstallments] = useState(false)
  const [assignInstallment, setAssignInstallment] = useState(false)
  const showConversions =
    !!account &&
    tx.direction === "debit" &&
    !tx.isInternal &&
    !!tx.categoryId &&
    !tx.recurringTemplateId &&
    !tx.installmentItemId &&
    !tx.installmentSourceCount &&
    !tx.installmentForecast
  const conversionsDisabled = form.formState.isDirty || busy !== null
  const isCreditCard = account?.accountType === "credit_card"

  const canSave =
    form.formState.isDirty && busy === null && !form.formState.isSubmitting

  const visibleCategories = savedFirst(
    categories.filter(
      (c) => c.type === (direction === "credit" ? "income" : "expense")
    ),
    tx.categoryId
  )

  function changeDirection(d: "debit" | "credit") {
    form.setValue("direction", d, { shouldDirty: true })
    const t = d === "credit" ? "income" : "expense"
    if (categoryId && categories.find((c) => c.id === categoryId)?.type !== t)
      setCategoryId(null)
  }

  async function save(input: TransactionUpdateFormValues) {
    setApiError(null)
    setBusy("save")
    try {
      const res = await fetch(`/api/transactions/${tx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...input,
          description: input.description.trim(),
        }),
      })
      if (!res.ok)
        throw new Error(
          await financeResponseError(
            res,
            "No se pudo guardar el movimiento. Inténtalo otra vez."
          )
        )
      haptic("success")
      onClose()
      router.refresh()
    } catch (error) {
      haptic("error")
      setApiError(
        error instanceof Error
          ? error.message
          : "No se pudo guardar el movimiento."
      )
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    setApiError(null)
    setBusy("delete")
    haptic("heavy")
    try {
      const res = await fetch(`/api/transactions/${tx.id}`, {
        method: "DELETE",
      })
      if (!res.ok)
        throw new Error(
          await financeResponseError(
            res,
            "No se pudo eliminar el movimiento. Inténtalo otra vez."
          )
        )
      onClose()
      router.refresh()
    } catch (error) {
      haptic("error")
      setApiError(
        error instanceof Error
          ? error.message
          : "No se pudo eliminar el movimiento."
      )
    } finally {
      setBusy(null)
    }
  }

  const conversionsNoteId = `transaction-conversions-${tx.id}-${instanceId}`
  const editor = (
    <div className="flex flex-col gap-6">
    <form
      id={`edit-transaction-${tx.id}-${instanceId}`}
      onSubmit={form.handleSubmit(save)}
      className="flex flex-col gap-6"
      noValidate
    >
      {apiError && (
        <p
          role="alert"
          className="rounded-md bg-destructive-soft px-3 py-2 text-callout text-destructive"
        >
          {apiError}
        </p>
      )}

      <ModalSection plain>
        <div className="flex flex-col gap-4">
          <FinanceField
            id={`transaction-description-${tx.id}-${instanceId}`}
            label="Descripción"
            required
            error={form.formState.errors.description?.message}
          >
            <Input
              id={`transaction-description-${tx.id}-${instanceId}`}
              {...form.register("description")}
              inputMode="text"
              required
              aria-invalid={!!form.formState.errors.description}
              aria-describedby={
                form.formState.errors.description
                  ? `transaction-description-${tx.id}-${instanceId}-error`
                  : undefined
              }
            />
          </FinanceField>
          <DirectionToggle
            value={direction}
            onChange={changeDirection}
            disabled={isInstallment || busy !== null}
          />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-4">
            <Controller
              name="amount"
              control={form.control}
              render={({ field, fieldState }) => (
                <FinanceField
                  id={`transaction-amount-${tx.id}-${instanceId}`}
                  label={`Monto (${tx.currency})`}
                  required={!isInstallment}
                  error={fieldState.error?.message}
                  hint={
                    isInstallment
                      ? "Edita el monto en el plan de cuotas."
                      : undefined
                  }
                >
                  <MoneyFormInput
                    id={`transaction-amount-${tx.id}-${instanceId}`}
                    value={field.value}
                    onValueChange={field.onChange}
                    currency={tx.currency as CurrencyCode}
                    readOnly={isInstallment}
                    required={!isInstallment}
                    className="tabular text-right font-semibold"
                    aria-invalid={!!fieldState.error}
                    aria-describedby={
                      fieldState.error
                        ? `transaction-amount-${tx.id}-${instanceId}-error`
                        : isInstallment
                          ? `transaction-amount-${tx.id}-${instanceId}-hint`
                          : undefined
                    }
                  />
                </FinanceField>
              )}
            />
            <Controller
              name="date"
              control={form.control}
              render={({ field, fieldState }) => (
                <FinanceField
                  id={`transaction-date-${tx.id}-${instanceId}`}
                  label="Fecha"
                  required
                  error={fieldState.error?.message}
                >
                  <DatePicker
                    id={`transaction-date-${tx.id}-${instanceId}`}
                    value={field.value}
                    onChange={field.onChange}
                    invalid={!!fieldState.error}
                    describedBy={
                      fieldState.error
                        ? `transaction-date-${tx.id}-${instanceId}-error`
                        : undefined
                    }
                  />
                </FinanceField>
              )}
            />
          </div>
        </div>
      </ModalSection>

      <ModalSection plain title="Categoría">
        <CategoryBudgetLine
          category={categories.find((c) => c.id === categoryId)}
        />
        {visibleCategories.length === 0 ? (
          <p className="text-callout text-ink-2">
            Sin categorías de {direction === "credit" ? "ingreso" : "gasto"}.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {!tx.recurringTemplateId && !isInstallment && (
                <Chip
                  active={categoryId === null}
                  onClick={() => setCategoryId(null)}
                >
                  <CircleDashed size={16} /> Sin categoría
                </Chip>
              )}
              {visibleCategories.map((c) => (
                <Chip
                  key={c.id}
                  active={c.id === categoryId}
                  onClick={() =>
                    setCategoryId(
                      c.id === categoryId &&
                        !tx.recurringTemplateId &&
                        !isInstallment
                        ? null
                        : c.id
                    )
                  }
                >
                  <CategoryIcon
                    icon={c.icon}
                    size={16}
                    color={c.color ?? undefined}
                  />{" "}
                  {c.name}
                </Chip>
              ))}
            </div>
            {tx.recurringTemplateId && (
              <p className="text-caption text-ink-3">
                El cambio se aplica a la recurrencia. Para quitar la categoría,
                elimina primero la recurrencia.
              </p>
            )}
            {isInstallment && (
              <p className="text-caption text-ink-3">
                El cambio se aplica a todas las cuotas y a la compra original.
              </p>
            )}
          </>
        )}
      </ModalSection>
    </form>

      {links(form.formState.isDirty)}

      {showConversions && (
      <ModalSection
        title="Acciones"
        footer={
          form.formState.isDirty && (
            <span id={conversionsNoteId}>
              Guarda los cambios para continuar.
            </span>
          )
        }
      >
              <button
                type="button"
                disabled={conversionsDisabled}
                aria-describedby={
                  form.formState.isDirty ? conversionsNoteId : undefined
                }
                onClick={() => {
                  haptic("light")
                  setMakeRecurring(true)
                }}
                className={modalActionRow}
              >
                <Repeat aria-hidden className="text-ink-2" />
                <span className="min-w-0 flex-1">Hacer recurrente</span>
                <ChevronRight aria-hidden className="size-4! text-ink-3" />
              </button>
              <button
                type="button"
                disabled={conversionsDisabled}
                aria-describedby={
                  form.formState.isDirty ? conversionsNoteId : undefined
                }
                onClick={() => {
                  haptic("light")
                  if (isCreditCard) setMakeInstallments(true)
                  else setAssignInstallment(true)
                }}
                className={modalActionRow}
              >
                <CreditCard aria-hidden className="text-ink-2" />
                <span className="min-w-0 flex-1">
                  {isCreditCard ? "Pasar a cuotas" : "Es una cuota"}
                </span>
                <ChevronRight aria-hidden className="size-4! text-ink-3" />
              </button>
      </ModalSection>
      )}
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <ModalDangerRow
                type="button"
                disabled={busy !== null}
              >
                <Trash2 aria-hidden />
                <span className="min-w-0 flex-1">Eliminar movimiento</span>
              </ModalDangerRow>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {deleteCopy(tx.direction === "credit").title}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {deleteCopy(tx.direction === "credit").description}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel type="button">Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  type="button"
                  onClick={remove}
                  variant="destructive"
                >
                  Eliminar
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

      <ModalActions
        cancel={{
          label: "Cancelar",
          onClick: onClose,
          disabled: busy !== null,
        }}
        primary={{
          label: "Guardar",
          form: `edit-transaction-${tx.id}-${instanceId}`,
          busy: busy === "save",
          disabled: !canSave,
        }}
      />
    </div>
  )


  return (
    <>
      {editor}
      {makeRecurring && (
        <RecurringModal
          open
          onOpenChange={setMakeRecurring}
          onSaved={onClose}
          accounts={accounts}
          categories={categories}
          preset={{
            label: tx.description,
            accountId: tx.accountId,
            categoryId: tx.categoryId,
            baseAmount: Math.abs(tx.amount),
            dayOfMonth: new Date(tx.date).getUTCDate(),
            sourceTransactionId: tx.id,
          }}
        />
      )}
      {makeInstallments && (
        <InstallmentModal
          open
          onOpenChange={setMakeInstallments}
          onCreated={onClose}
          accounts={accounts}
          categories={categories}
          kind="card"
          preset={{
            description: tx.description,
            accountId: tx.accountId,
            categoryId: tx.categoryId,
            totalAmount: Math.abs(tx.amount),
            sourceTransactionId: tx.id,
          }}
        />
      )}
      {assignInstallment && (
        <AssignToInstallmentModal
          open
          onOpenChange={setAssignInstallment}
          transactionId={tx.id}
          onAssigned={onClose}
        />
      )}
    </>
  )
}

function ConnectedDetail({
  tx,
  account,
  accounts,
  categories,
  links,
  onClose,
}: {
  tx: TransactionDTO
  account: AccountDTO | undefined
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  links: (dirty: boolean) => React.ReactNode
  onClose: () => void
}) {
  const router = useRouter()
  const income = tx.direction === "credit"
  const [categoryId, setCategoryId] = useState<string | null>(tx.categoryId)
  const [saving, setSaving] = useState(false)
  const [savingCategory, setSavingCategory] = useState(false)
  const [learn, setLearn] = useState<{
    sameTextCount: number
    learnedCategoryId: string | null
  } | null>(null)
  const [recurringActive, setRecurringActive] = useState(
    tx.recurringIsActive !== false
  )
  const [makeRecurring, setMakeRecurring] = useState(false)
  const [makeInstallments, setMakeInstallments] = useState(false)
  const [assignInstallment, setAssignInstallment] = useState(false)
  const [makeLoan, setMakeLoan] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmDeleteTx, setConfirmDeleteTx] = useState(false)
  const changed = categoryId !== tx.categoryId
  const isCreditCard = account?.accountType === "credit_card"
  const inInstallmentPlan =
    !!tx.installmentItemId || !!tx.installmentSourceCount
  const showConversions =
    !!account &&
    !tx.recurringTemplateId &&
    !income &&
    !!tx.categoryId &&
    !tx.installmentItemId &&
    !tx.installmentSourceCount
  const visibleCategories = savedFirst(
    categories.filter((c) => c.type === (income ? "income" : "expense")),
    tx.categoryId
  )

  async function run(request: () => Promise<Response>, failure: string) {
    setSaving(true)
    try {
      const res = await request()
      if (res.ok) return res
    } catch {
      // Sin red: mismo aviso que un rechazo.
    } finally {
      setSaving(false)
    }
    haptic("error")
    toast.error(failure)
    return null
  }

  async function saveCategory() {
    setSavingCategory(true)
    const res = await run(
      () =>
        fetch(
          tx.installmentForecast
            ? `/api/installments/${tx.installmentPlanId}`
            : `/api/transactions/${tx.id}/category`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ categoryId }),
          }
        ),
      "No se pudo guardar la categoría"
    )
    setSavingCategory(false)
    if (!res) return
    haptic("success")
    if (!categoryId || tx.installmentForecast) {
      onClose()
      router.refresh()
      return
    }
    const data = await res.json().catch(() => ({}))
    setLearn({
      sameTextCount: Number(data.sameTextCount) || 0,
      learnedCategoryId: data.learnedCategoryId ?? null,
    })
  }

  async function toggleRecurring() {
    if (!tx.recurringTemplateId) return
    const res = await run(
      () =>
        fetch(`/api/recurring/${tx.recurringTemplateId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: !recurringActive }),
        }),
      "No se pudo cambiar la recurrencia"
    )
    if (!res) return
    haptic("success")
    setRecurringActive(!recurringActive)
    toast.success(
      recurringActive ? "Recurrencia pausada" : "Recurrencia reanudada"
    )
    router.refresh()
  }

  async function deleteRecurring() {
    if (!tx.recurringTemplateId) return
    haptic("heavy")
    const res = await run(
      () => fetch(`/api/recurring/${tx.recurringTemplateId}`, { method: "DELETE" }),
      "No se pudo eliminar la recurrencia"
    )
    if (!res) return
    haptic("success")
    toast.success(
      "Recurrencia eliminada; los movimientos cobrados se conservan"
    )
    onClose()
    router.refresh()
  }

  async function removeTx() {
    haptic("heavy")
    const res = await run(
      () => fetch(`/api/transactions/${tx.id}`, { method: "DELETE" }),
      "No se pudo eliminar el movimiento"
    )
    if (!res) return
    haptic("success")
    toast.success(
      income
        ? "Ingreso eliminado; el saldo bajó"
        : "Gasto eliminado; el saldo subió"
    )
    onClose()
    router.refresh()
  }

  async function finishLearn({
    note,
    applyToSameText,
  }: {
    note: string
    applyToSameText: boolean
  }) {
    setSaving(true)
    try {
      if (note.trim() || applyToSameText) {
        await fetch("/api/categorization/corrections", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transactionId: tx.id,
            note: note.trim() || undefined,
            applyToSameText,
          }),
        }).catch(() => {})
        haptic(applyToSameText ? "success" : "light")
      }
    } finally {
      setSaving(false)
    }
    onClose()
    router.refresh()
  }

  if (learn) {
    return (
      <div className="flex flex-col gap-6">
        <CorrectionLearnStep
          description={tx.description}
          sameTextCount={learn.sameTextCount}
          learnedCategoryName={
            categories.find((c) => c.id === learn.learnedCategoryId)?.name ??
            null
          }
          saving={saving}
          onFinish={finishLearn}
        />
      </div>
    )
  }


  return (
    <div className="flex flex-col gap-6">
      <dl className="empty:hidden">
        <ModalDataRow label={tx.status === "pending" && (tx.recurringTemplateId || tx.installmentForecast) ? "Descripción" : "Aviso del banco"} value={tx.description} />
        {tx.recurringTemplateId && (
          <ModalDataRow
            label="Recurrencia"
            value={recurringActive ? "Activa" : "Pausada"}
          />
        )}
        {tx.recurringTemplateId && (
          <ModalDataRow
            label="Vigencia"
            value={
              tx.recurringEndDate
                ? `Hasta el ${fullDate(tx.recurringEndDate)}`
                : "Sin fecha de término"
            }
          />
        )}
        {tx.installmentItemId && (
          <ModalDataRow
            label="Cuotas"
            value={
              <Link href="/recurring#cuotas" className={DATA_LINK}>
                Ver plan de cuotas
              </Link>
            }
          />
        )}
        {tx.installmentSourceCount && (
          <ModalDataRow
            label="Cuotas"
            value={
              <Link href="/recurring#cuotas" className={DATA_LINK}>
                Compra en {tx.installmentSourceCount} cuotas
              </Link>
            }
          />
        )}
      </dl>

      <ModalSection plain title="Categoría">
        <CategoryBudgetLine
          category={categories.find((c) => c.id === categoryId)}
        />
        {visibleCategories.length === 0 ? (
          <p className="text-callout text-ink-2">
            Sin categorías de {income ? "ingreso" : "gasto"}.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {!tx.recurringTemplateId && !inInstallmentPlan && (
                <Chip
                  active={categoryId === null}
                  onClick={() => setCategoryId(null)}
                >
                  <CircleDashed size={16} /> Sin categoría
                </Chip>
              )}
              {visibleCategories.map((c) => (
                <Chip
                  key={c.id}
                  active={c.id === categoryId}
                  onClick={() =>
                    setCategoryId(
                      c.id === categoryId &&
                        !tx.recurringTemplateId &&
                        !inInstallmentPlan
                        ? null
                        : c.id
                    )
                  }
                >
                  <CategoryIcon
                    icon={c.icon}
                    size={16}
                    color={c.color ?? undefined}
                  />{" "}
                  {c.name}
                </Chip>
              ))}
            </div>
            {tx.recurringTemplateId && (
              <p className="text-caption text-ink-3">
                El cambio se aplica a la recurrencia. Para quitar la categoría,
                elimina primero la recurrencia.
              </p>
            )}
            {inInstallmentPlan && (
              <p className="text-caption text-ink-3">
                El cambio se aplica a todas las cuotas y a la compra original.
              </p>
            )}
          </>
        )}
      </ModalSection>

      {links(changed)}

      {(tx.recurringTemplateId || showConversions) && (
        <ModalSection title="Acciones">
            {tx.recurringTemplateId && (
              <button
                type="button"
                onClick={toggleRecurring}
                disabled={saving}
                className={modalActionRow}
              >
                {recurringActive ? (
                  <PauseCircle aria-hidden className="text-ink-2" />
                ) : (
                  <PlayCircle aria-hidden className="text-ink-2" />
                )}
                <span className="min-w-0 flex-1">
                  {recurringActive ? "Pausar recurrencia" : "Reanudar recurrencia"}
                </span>
              </button>
            )}
            {!tx.recurringTemplateId && showConversions && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    haptic("light")
                    setMakeRecurring(true)
                  }}
                  disabled={saving}
                  className={modalActionRow}
                >
                  <Repeat aria-hidden className="text-ink-2" />
                  <span className="min-w-0 flex-1">Hacer recurrente</span>
                  <ChevronRight aria-hidden className="size-4! text-ink-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    haptic("light")
                    if (isCreditCard) setMakeInstallments(true)
                    else setAssignInstallment(true)
                  }}
                  disabled={saving}
                  className={modalActionRow}
                >
                  <CreditCard aria-hidden className="text-ink-2" />
                  <span className="min-w-0 flex-1">
                    {isCreditCard ? "Pasar a cuotas" : "Es una cuota"}
                  </span>
                  <ChevronRight aria-hidden className="size-4! text-ink-3" />
                </button>
              </>
            )}
        </ModalSection>
      )}
            {tx.recurringTemplateId && (
              <ModalDangerRow
                type="button"
                onClick={() => setConfirmDelete(true)}
                disabled={saving}
              >
                <Trash2 aria-hidden />
                <span className="min-w-0 flex-1">Eliminar recurrencia</span>
              </ModalDangerRow>
            )}
            {(income || !tx.categoryId || tx.duplicateInstallmentPayment) &&
              !tx.recurringTemplateId &&
              !inInstallmentPlan &&
              !tx.installmentForecast && (
                <ModalDangerRow
                  type="button"
                  onClick={() => setConfirmDeleteTx(true)}
                  disabled={saving}
                >
                  <Trash2 aria-hidden />
                  <span className="min-w-0 flex-1">
                    {income ? "Eliminar ingreso" : "Eliminar gasto"}
                  </span>
                </ModalDangerRow>
              )}
      <ModalActions
        cancel={{ label: "Cancelar", onClick: onClose, disabled: saving }}
        primary={{
          label: "Guardar categoría",
          onClick: saveCategory,
          busy: savingCategory,
          disabled: !changed || saving,
        }}
      />

      <AlertDialog open={confirmDeleteTx} onOpenChange={setConfirmDeleteTx}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleteCopy(income).title}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteCopy(income).description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              onClick={removeTx}
              variant="destructive"
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la recurrencia?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borra la plantilla y deja de cobrarse. Los movimientos ya
              cobrados se conservan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              onClick={deleteRecurring}
              variant="destructive"
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {assignInstallment && (
        <AssignToInstallmentModal
          open
          onOpenChange={setAssignInstallment}
          transactionId={tx.id}
          onAssigned={onClose}
          onCreateLoan={() => {
            setAssignInstallment(false)
            setMakeLoan(true)
          }}
        />
      )}

      {makeLoan && (
        <InstallmentModal
          open
          onOpenChange={setMakeLoan}
          onCreated={onClose}
          accounts={accounts}
          categories={categories}
          kind="loan"
          preset={{
            accountId: tx.accountId,
            categoryId: categoryId ?? tx.categoryId,
            startIndex: parseInstallmentNumber(tx.description) ?? undefined,
            dayOfMonth: new Date(tx.date).getUTCDate(),
            startMonth: tx.date.slice(0, 7),
          }}
        />
      )}

      {makeInstallments && (
        <InstallmentModal
          open
          onOpenChange={setMakeInstallments}
          onCreated={onClose}
          accounts={accounts}
          categories={categories}
          kind="card"
          preset={{
            description: tx.description,
            accountId: tx.accountId,
            categoryId: categoryId ?? tx.categoryId,
            totalAmount: Math.abs(tx.amount),
            sourceTransactionId: tx.id,
          }}
        />
      )}

      {makeRecurring && (
        <RecurringModal
          open
          onOpenChange={setMakeRecurring}
          onSaved={onClose}
          accounts={accounts}
          categories={categories}
          preset={{
            label: tx.description,
            accountId: tx.accountId,
            categoryId: tx.categoryId,
            baseAmount: Math.abs(tx.amount),
            dayOfMonth: new Date(tx.date).getUTCDate(),
            sourceTransactionId: tx.id,
          }}
        />
      )}
    </div>
  )
}

const DATA_LINK =
  "inline-flex min-h-11 items-center font-semibold text-primary underline-offset-2 hover:underline"

export function DirectionToggle({
  value,
  onChange,
  disabled,
}: {
  value: Direction
  onChange: (d: Direction) => void
  disabled?: boolean
}) {
  return (
    <Segmented
      label="Tipo de movimiento"
      value={value}
      disabled={disabled}
      onChange={(d) => {
        haptic("light")
        onChange(d)
      }}
      options={[
        { value: "debit", label: "− Gasto" },
        { value: "credit", label: "+ Ingreso" },
      ]}
      className="w-full"
    />
  )
}

export function Chip({
  active,
  onClick,
  disabled,
  children,
}: {
  active?: boolean
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic("light")
        onClick()
      }}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        "press flex min-h-11 max-w-full shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-callout font-semibold wrap-anywhere transition-colors disabled:opacity-45 [&_svg]:shrink-0",
        active
          ? "bg-primary text-primary-foreground [&_svg]:stroke-current!"
          : "bg-secondary text-foreground hover:bg-surface-3"
      )}
    >
      {children}
    </button>
  )
}
