"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { ModalSection, ResponsiveModal } from "@/components/ui/responsive-modal"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { haptic } from "@/lib/haptics"
import { formatCLP, todayKey } from "@/lib/finance-format"
import { CategoryIcon } from "./category-icons"
import { MonthPicker } from "./month-picker"
import { Chip, savedFirst } from "./transaction-modal"
import { DayOfMonthPicker } from "./day-of-month-picker"
import { useCardCalendar } from "./card-calendar"
import { isInstallmentPayable, schedule } from "@/arch/v1/domain/finance/installment.domain"
import type {
  AccountDTO,
  CategoryDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

export type InstallmentPreset = {
  description?: string
  accountId?: string
  categoryId?: string | null
  totalAmount?: number
  sourceTransactionId?: string
  startIndex?: number
  dayOfMonth?: number
  startMonth?: string
}

function defaultAmounts(total: number, count: number): number[] {
  const base = Math.floor(total / count)
  return Array.from({ length: count }, (_, i) =>
    i === count - 1 ? total - base * (count - 1) : base
  )
}

function shortDate(d: Date): string {
  return d.toLocaleDateString("es-CL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

export function InstallmentModal({
  open,
  onOpenChange,
  onCreated,
  accounts,
  categories,
  kind,
  preset,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreated?: () => void
  accounts: AccountDTO[]
  categories: CategoryDTO[]
  kind: "card" | "loan"
  preset?: InstallmentPreset | null
}) {
  const router = useRouter()
  const calendar = useCardCalendar()
  const today = new Date()
  const civilToday = todayKey(today)

  const eligible =
    kind === "card"
      ? accounts.filter((a) => a.accountType === "credit_card")
      : accounts
  const expenseCategories = savedFirst(
    categories.filter((c) => c.type === "expense"),
    preset?.categoryId ?? null
  )

  const [description, setDescription] = useState(preset?.description ?? "")
  const [accountId, setAccountId] = useState(
    preset?.accountId ?? eligible[0]?.id ?? ""
  )
  const [categoryId, setCategoryId] = useState<string | null>(
    preset?.categoryId ?? expenseCategories[0]?.id ?? null
  )
  const [total, setTotal] = useState(preset?.totalAmount ?? 0)
  const [count, setCount] = useState(kind === "loan" ? 48 : 12)
  const countPresets = kind === "loan" ? [12, 24, 36, 48, 60] : [3, 6, 12, 18, 24, 36, 48]
  const [otherCount, setOtherCount] = useState(false)
  const [startIndex, setStartIndex] = useState(preset?.startIndex ?? 1)
  const [day, setDay] = useState(preset?.dayOfMonth ?? today.getDate())
  const [startMonth, setStartMonth] = useState(
    preset?.startMonth ?? monthValue(nextMonth(today))
  )
  const [amounts, setAmounts] = useState<number[] | null>(null)
  const [unpaid, setUnpaid] = useState<Set<number>>(new Set())
  const [saving, setSaving] = useState(false)

  const lockedCategory = preset?.categoryId
    ? categories.find((c) => c.id === preset.categoryId)
    : undefined

  const account = eligible.find((a) => a.id === accountId) ?? eligible[0]
  const startDate = startOfMonth(startMonth)
  const dates = schedule(startDate, day, count, startIndex, { kind, ...calendar })
  const pendingCount = Math.max(1, count - startIndex + 1)
  const values = amounts ?? defaultAmounts(total, pendingCount)
  const sum = values.reduce((a, b) => a + b, 0)
  const mustMatchTotal = kind === "card"
  const sumOk = !mustMatchTotal || sum === total

  const overdue = new Set(
    dates.flatMap((date, i) =>
      i + 1 >= startIndex && isInstallmentPayable(date, civilToday) ? [i + 1] : []
    )
  )
  const paidIndexes = [...overdue].filter((i) => !unpaid.has(i))

  const canSave =
    !!description.trim() &&
    !!account &&
    !!categoryId &&
    total > 0 &&
    count >= 1 &&
    sumOk &&
    !saving

  function setAmountAt(pos: number, value: number) {
    const next = [...values]
    next[pos] = value
    setAmounts(next)
  }

  function setCountAndReset(n: number) {
    setCount(n)
    setAmounts(null)
    setUnpaid(new Set())
  }

  async function save() {
    if (!canSave || !account || !categoryId) return
    setSaving(true)
    const res = await fetch("/api/installments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        accountId: account.id,
        categoryId,
        description: description.trim(),
        totalAmount: total,
        installmentsCount: count,
        startIndex,
        startDate: startDate.toISOString(),
        dayOfMonth: day,
        amounts: values,
        paidIndexes,
        sourceTransactionId: preset?.sourceTransactionId,
      }),
    })
    const data = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok) {
      haptic("error")
      return toast.error(data.error ?? "No se pudo crear el plan")
    }
    haptic("success")
    toast.success("Plan de cuotas creado")
    onOpenChange(false)
    onCreated?.()
    router.refresh()
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title={kind === "card" ? "Pasar a cuotas" : "Crédito en cuotas"}
      cancel={
        eligible.length === 0
          ? undefined
          : {
              label: "Cancelar",
              disabled: saving,
              onClick: () => onOpenChange(false),
            }
      }
      primary={
        eligible.length === 0
          ? undefined
          : {
              label: saving ? "Creando…" : "Crear plan",
              onClick: save,
              busy: saving,
              disabled: !canSave,
            }
      }
    >
      {eligible.length === 0 ? (
        <div className="px-4 py-10 text-center text-callout text-muted-foreground">
          {kind === "card"
            ? "Las cuotas de tarjeta necesitan una cuenta de crédito."
            : "Necesitas una cuenta para registrar un crédito."}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <ModalSection plain title="Qué se debe">
            <Input
              placeholder={
                kind === "card" ? "Ej. Notebook" : "Ej. Crédito de consumo"
              }
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              aria-label="Descripción"
              
            />
            {eligible.length > 1 && (
              <ChipRow>
                {eligible.map((a) => (
                  <Chip
                    key={a.id}
                    active={a.id === accountId}
                    onClick={() => setAccountId(a.id)}
                  >
                    {a.name}
                  </Chip>
                ))}
              </ChipRow>
            )}
            {lockedCategory ? (
              <div>
                <span className="inline-flex h-11 items-center gap-1.5 rounded-md bg-secondary px-3 text-callout">
                  <CategoryIcon
                    icon={lockedCategory.icon}
                    size={16}
                    color={lockedCategory.color ?? undefined}
                  />{" "}
                  {lockedCategory.name}
                </span>
              </div>
            ) : (
              <ChipRow>
                {expenseCategories.map((c) => (
                  <Chip
                    key={c.id}
                    active={c.id === categoryId}
                    onClick={() => setCategoryId(c.id)}
                  >
                    <CategoryIcon
                      icon={c.icon}
                      size={16}
                      color={c.color ?? undefined}
                    />{" "}
                    {c.name}
                  </Chip>
                ))}
              </ChipRow>
            )}
          </ModalSection>

          <ModalSection plain title="Cuánto y en cuántas">
            <div className="flex items-baseline gap-2">
              <span className="text-title text-ink-3">
                $
              </span>
              <Input
                inputMode="numeric"
                value={total ? total.toLocaleString("es-CL") : ""}
                onChange={(e) => {
                  setTotal(Number(e.target.value.replace(/\D/g, "")) || 0)
                  setAmounts(null)
                }}
                placeholder="0"
                aria-label="Monto total"
                className="tabular h-12 border-0 bg-transparent px-0 text-display font-semibold shadow-none focus-visible:ring-0 md:text-display"
              />
            </div>
            <span className="block text-caption text-muted-foreground">
              {kind === "card"
                ? "El precio de la compra, sin los intereses del banco."
                : "El saldo del crédito: lo que falta pagar, tal como lo muestra el banco. Ya incluye los intereses."}
            </span>
            <ChipRow>
              {countPresets.map((n) => (
                <Chip
                  key={n}
                  active={!otherCount && n === count}
                  onClick={() => {
                    setOtherCount(false)
                    setCountAndReset(n)
                  }}
                >
                  {n} cuotas
                </Chip>
              ))}
              <Chip
                active={otherCount || !countPresets.includes(count)}
                onClick={() => setOtherCount(true)}
              >
                Otro…
              </Chip>
            </ChipRow>
            {(otherCount || !countPresets.includes(count)) && (
              <label className="flex items-center justify-between gap-3 text-callout">
                <span className="text-muted-foreground">Cuotas en total</span>
                <Input
                  inputMode="numeric"
                  value={count}
                  onChange={(e) => {
                    const n = Number(e.target.value.replace(/\D/g, "")) || 1
                    setCountAndReset(Math.min(n, 240))
                  }}
                  aria-label="Número total de cuotas"
                  className="tabular h-11 w-20 text-right text-body md:text-body"
                />
              </label>
            )}
            {kind === "loan" && (
              <label className="flex items-center justify-between gap-3 text-callout">
                <span className="text-muted-foreground">
                  {preset?.startMonth
                    ? "¿Qué cuota es este pago?"
                    : "Próxima cuota a pagar"}
                </span>
                <span className="flex items-center gap-1.5">
                  <Input
                    inputMode="numeric"
                    value={startIndex}
                    onChange={(e) => {
                      const n = Number(e.target.value.replace(/\D/g, "")) || 1
                      setStartIndex(Math.min(Math.max(n, 1), count))
                      setAmounts(null)
                    }}
                    aria-label="Número de la próxima cuota"
                    className="tabular h-11 w-16 text-right text-body md:text-body"
                  />
                  <span className="text-muted-foreground">de {count}</span>
                </span>
              </label>
            )}
            {total > 0 && (
              <div className="sheet-group px-4 py-3 text-callout">
                <p className="text-muted-foreground">
                  Quedan{" "}
                  <strong className="tabular text-foreground">
                    {pendingCount}
                  </strong>{" "}
                  cuotas de{" "}
                  <strong className="tabular text-foreground">
                    {formatCLP(values[0] ?? 0)}
                  </strong>
                  {values.length > 1 &&
                    values[values.length - 1] !== values[0] && (
                      <>
                        {" "}
                        y una última de{" "}
                        <strong className="tabular text-foreground">
                          {formatCLP(values[values.length - 1])}
                        </strong>
                      </>
                    )}
                  .
                </p>
                {kind === "loan" && (
                  <p className="mt-1 text-muted-foreground">
                    Compáralo con el plazo pendiente y el valor de cuota que te
                    muestra el banco: si no calzan, revisa el total de cuotas o
                    la próxima a pagar.
                  </p>
                )}
              </div>
            )}
            {startIndex > 1 && (
              <span className="block text-caption text-muted-foreground">
                Las cuotas 1 a {startIndex - 1} se dan por pagadas: cuentan para
                el avance, pero no generan gasto en meses anteriores.
              </span>
            )}
          </ModalSection>

          <ModalSection plain title="Cuándo se paga">
            <label className="flex items-center justify-between gap-3 text-callout">
              <span className="text-muted-foreground">
                {kind === "loan"
                  ? `Mes de la cuota ${startIndex}`
                  : "Primera cuota"}
              </span>
              <MonthPicker
                period={{
                  year: startDate.getUTCFullYear(),
                  month: startDate.getUTCMonth() + 1,
                }}
                onSelect={(y, m) =>
                  setStartMonth(`${y}-${String(m).padStart(2, "0")}`)
                }
                withYear
                className="h-(--ctl) rounded-md bg-secondary px-3 text-body font-normal hover:bg-surface-3"
              />
            </label>
            {kind === "loan" && <DayOfMonthPicker value={day} onChange={setDay} />}
            <span className="block text-caption text-muted-foreground">
              {kind === "loan"
                ? `La cuota ${startIndex} vence el ${shortDate(dates[startIndex - 1])} y la última el ${shortDate(dates[dates.length - 1])}.`
                : `Cada cuota se factura al cierre de la tarjeta. La primera se factura el ${shortDate(dates[0])}.`}
            </span>
          </ModalSection>

          <ModalSection plain title="Cronograma">
            {overdue.size > 0 && (
              <p className="text-caption text-muted-foreground">
                Las cuotas que ya vencieron vienen marcadas como pagadas.
                Desmarca las que quedaste debiendo.
              </p>
            )}
            <ul className="flex flex-col gap-1">
              {dates.slice(startIndex - 1).map((date, pos) => {
                const index = pos + startIndex
                const isOverdue = overdue.has(index)
                const paid = isOverdue && !unpaid.has(index)
                return (
                  <li
                    key={index}
                    className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 py-2 sm:grid-cols-[auto_7rem_minmax(0,1fr)_5.5rem] sm:gap-3"
                  >
                    <span className="tabular w-6 shrink-0 text-caption text-muted-foreground">
                      {index}
                    </span>
                    <span className="col-span-2 text-callout text-ink-2 sm:col-span-1">
                      {shortDate(date)}
                    </span>
                    <Input
                      inputMode="numeric"
                      value={values[pos]?.toLocaleString("es-CL") ?? ""}
                      onChange={(e) =>
                        setAmountAt(
                          pos,
                          Number(e.target.value.replace(/\D/g, "")) || 0
                        )
                      }
                      aria-label={`Monto de la cuota ${index}`}
                      className="tabular col-span-2 h-11 min-w-0 px-3 text-right text-body sm:col-span-1"
                    />
                    {isOverdue ? (
                      <button
                        type="button"
                        onClick={() => {
                          const next = new Set(unpaid)
                          if (paid) next.add(index)
                          else next.delete(index)
                          setUnpaid(next)
                        }}
                        aria-label={paid
                          ? `Pagada. Marcar cuota ${index} como pendiente`
                          : `Debiendo. Marcar cuota ${index} como pagada`
                        }
                        className={cn(
                          "press h-11 w-22 shrink-0 rounded-md px-2 text-callout font-semibold transition-colors",
                          paid
                            ? "bg-primary-soft text-primary"
                            : "bg-destructive-soft text-destructive"
                        )}
                      >
                        {paid ? "Pagada" : "Debiendo"}
                      </button>
                    ) : (
                      <span className="hidden sm:block" aria-hidden />
                    )}
                  </li>
                )
              })}
            </ul>
            {mustMatchTotal && sum !== total && (
              <p className="text-caption text-destructive">
                Las cuotas suman {formatCLP(sum)} y el total es{" "}
                {formatCLP(total)}. Ajusta {formatCLP(Math.abs(total - sum))}.
              </p>
            )}
          </ModalSection>
        </div>
      )}
    </ResponsiveModal>
  )
}

function nextMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 1)
}

function monthValue(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}

function startOfMonth(value: string): Date {
  const [y, m] = value.split("-").map(Number)
  return new Date(Date.UTC(y, (m || 1) - 1, 1))
}


function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="-mx-(--pad-sheet) flex scrollbar-none gap-2 overflow-x-auto px-(--pad-sheet) pb-1">
      {children}
    </div>
  )
}
