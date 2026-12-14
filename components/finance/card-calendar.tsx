"use client"

import { createContext, useContext, type ReactNode } from "react"
import type { BudgetPeriodSettings } from "@/arch/v1/application/finance-use-cases/budget-period-use-cases"

type CardCalendar = Pick<BudgetPeriodSettings, "overrides" | "holidays">
const CardCalendarContext = createContext<CardCalendar>({ overrides: {} })

export function CardCalendarProvider({
  calendar,
  children,
}: {
  calendar: CardCalendar
  children: ReactNode
}) {
  return <CardCalendarContext value={calendar}>{children}</CardCalendarContext>
}

export const useCardCalendar = () => useContext(CardCalendarContext)
