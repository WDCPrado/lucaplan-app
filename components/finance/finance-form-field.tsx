"use client"

import type { ReactNode, ComponentProps } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { groupByCurrency } from "@/lib/finance-format"
import {
  CURRENCY_DECIMALS,
  type CurrencyCode,
} from "@/arch/v1/domain/finance/money"

export function FinanceField({
  id,
  label,
  error,
  hint,
  inline = false,
  children,
}: {
  id: string
  label: string
  error?: string
  hint?: ReactNode
  required?: boolean
  inline?: boolean
  children: ReactNode
}) {
  if (inline)
    return (
      <div className="grid min-h-12 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4">
        <Label htmlFor={id}>{label}</Label>
        <span className="row-span-2">{children}</span>
        {hint && (
          <p id={`${id}-hint`} className="mt-1 text-caption text-ink-3">
            {hint}
          </p>
        )}
      </div>
    )
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>
        {label}
      </Label>
      {children}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-callout text-destructive">
          {error}
        </p>
      )}
      {hint && (
        <p
          id={`${id}-hint`}
          className="text-caption text-ink-3"
        >
          {hint}
        </p>
      )}
    </div>
  )
}

export function MoneyFormInput({
  value,
  onValueChange,
  currency = "CLP",
  allowNegative = false,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange"> & {
  value: number
  onValueChange: (value: number) => void
  currency?: CurrencyCode
  allowNegative?: boolean
}) {
  const scale = 10 ** CURRENCY_DECIMALS[currency]
  return (
    <Input
      {...props}
      inputMode="numeric"
      maxLength={22}
      value={
        Object.is(value, -0)
          ? "-"
          : value === 0
            ? ""
            : groupByCurrency(value, currency)
      }
      onChange={(event) =>
        onValueChange(
          ((allowNegative && event.target.value.trim().startsWith("-")
            ? -1
            : 1) *
            Number(event.target.value.replace(/\D/g, "").slice(0, 15) || "0")) /
            scale
        )
      }
      className={`text-body ${props.className ?? ""}`}
    />
  )
}

export async function financeResponseError(
  response: Response,
  fallback: string
) {
  const body = await response.json().catch(() => null)
  return typeof body?.error === "string" ? body.error : fallback
}
