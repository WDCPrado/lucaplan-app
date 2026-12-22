"use client"

import { useState } from "react"
import { CalendarIcon } from "lucide-react"
import { es } from "date-fns/locale"
import { GlassDateReel } from "@/components/liquid-glass/glass-date-reel"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { ResponsivePopover } from "@/components/ui/responsive-modal"
import { isReelDate, isReelTime } from "@/lib/date-reel-value"
import { Segmented } from "./segmented"

const parseDate = (value: string) => new Date(`${value}T12:00:00`)
export const toISODate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

function initialDate(value: string, min?: string, max?: string) {
  const date = value || toISODate(new Date())
  return min && date < min ? min : max && date > max ? max : date
}

/** Date-only values stay date-only: no UTC conversion or shift of the banking period. */
export function DatePicker({
  id,
  invalid,
  describedBy,
  value,
  onChange,
  placeholder = "Elegir fecha",
  fromDate,
  toDate,
}: {
  id?: string
  invalid?: boolean
  describedBy?: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  fromDate?: string
  toDate?: string
}) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<"reel" | "calendar">("reel")
  const [draft, setDraft] = useState<string | null>(value || null)
  const valid = isReelDate(draft, fromDate, toDate)
  return (
    <ResponsivePopover
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(initialDate(value, fromDate, toDate))
        setOpen(next)
      }}
      title={placeholder}
      className="w-auto p-4"
      trigger={
        <Button
          type="button"
          id={id}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          variant="secondary"
          className="w-full min-w-0 justify-start rounded-md px-3 font-normal"
        >
          <CalendarIcon className="text-ink-3" />
          <span className="truncate">
            {value
              ? parseDate(value).toLocaleDateString("es-CL", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })
              : placeholder}
          </span>
        </Button>
      }
    >
      <div className="flex min-w-0 flex-col gap-3">
        <Segmented
          label="Forma de elegir fecha"
          value={view}
          onChange={setView}
          options={[
            { value: "reel", label: "Ruedas" },
            { value: "calendar", label: "Calendario" },
          ]}
        />
        {view === "reel" ? (
          <>
            <div
              className="liquid-date-reel flex justify-center"
              data-vaul-no-drag=""
            >
              <GlassDateReel
                mode="date"
                locale="es-CL"
                hourCycle={24}
                intro={false}
                aria-label={placeholder}
                value={draft}
                onValueChange={setDraft}
                min={fromDate}
                max={toDate}
              />
            </div>
            {!valid && (
              <p role="status" className="text-callout text-destructive">
                Elige una fecha dentro del período permitido.
              </p>
            )}
            <Button
              type="button"
              disabled={!valid}
              onClick={() => {
                if (!valid || !draft) return
                onChange(draft)
                setOpen(false)
              }}
            >
              Listo
            </Button>
          </>
        ) : (
          <Calendar
            mode="single"
            locale={es}
            selected={value ? parseDate(value) : undefined}
            defaultMonth={parseDate(initialDate(value, fromDate, toDate))}
            disabled={[
              ...(fromDate ? [{ before: parseDate(fromDate) }] : []),
              ...(toDate ? [{ after: parseDate(toDate) }] : []),
            ]}
            onSelect={(date) => {
              if (!date) return
              onChange(toISODate(date))
              setOpen(false)
            }}
          />
        )}
      </div>
    </ResponsivePopover>
  )
}

/** Split rows keep date and time usable on a 360px phone. The stored local ISO string is unchanged. */
export function DateTimePicker({
  id,
  value,
  onChange,
}: {
  id?: string
  value: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState<string | null>(value.slice(0, 10))
  const [time, setTime] = useState<string | null>(value.slice(11, 16))
  const valid = isReelDate(date) && isReelTime(time)
  return (
    <ResponsivePopover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDate(value.slice(0, 10))
          setTime(value.slice(11, 16))
        }
        setOpen(next)
      }}
      title="Fecha y hora del saldo"
      className="w-auto p-4"
      trigger={
        <Button
          id={id}
          type="button"
          variant="secondary"
          className="w-full min-w-0 justify-start rounded-md px-3 font-normal"
        >
          <CalendarIcon className="shrink-0 text-ink-3" />
          <span className="truncate">
            {isReelDate(value.slice(0, 10))
              ? `${parseDate(value.slice(0, 10)).toLocaleDateString("es-CL")} · ${value.slice(11, 16)}`
              : "Elegir fecha y hora"}
          </span>
        </Button>
      }
    >
      <div
        className="liquid-date-reel flex min-w-0 flex-col items-center gap-3"
        data-vaul-no-drag=""
      >
        <GlassDateReel
          mode="date"
          locale="es-CL"
          intro={false}
          aria-label="Fecha del saldo"
          value={date}
          onValueChange={setDate}
        />
        <GlassDateReel
          mode="time"
          locale="es-CL"
          hourCycle={24}
          minuteStep={1}
          intro={false}
          aria-label="Hora del saldo"
          value={time}
          onValueChange={setTime}
        />
        <Button
          type="button"
          className="w-full"
          disabled={!valid}
          onClick={() => {
            if (!valid) return
            onChange(`${date}T${time}`)
            setOpen(false)
          }}
        >
          Listo
        </Button>
      </div>
    </ResponsivePopover>
  )
}
