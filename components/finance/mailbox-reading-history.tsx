"use client"

import { currentPeriod, todayKey } from "@/lib/finance-format"
import { historyBoundary, historyMonths } from "@/arch/shared/mail-history"
import { useEffect, useId, useRef, useState } from "react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import type { ReadingStatus } from "@/arch/v1/domain/finance/mailbox-reading"
import {
  readingHistory,
  readingHistoryWindow,
  readingHistorySession,
  type ReadingHistorySession,
  type ReadingHistoryWindow,
} from "@/lib/mailbox-reading-schemas"
import { MonthPicker } from "./month-picker"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ModalSection } from "@/components/ui/responsive-modal"
import { FinanceField, financeResponseError } from "./finance-form-field"

const historyDate = new Intl.DateTimeFormat("es-CL", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})
export const formatHistoryDate = (iso: string) =>
  historyDate.format(new Date(iso))

type HistoryProgress = ReadingHistorySession["progress"]

function savedHistory(key: string): ReadingHistorySession | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? "null")
    return readingHistorySession.safeParse(data).data ?? null
  } catch {
    return null
  }
}

export function ReadingHistorySection({
  mailboxId,
  reading,
  disabled,
  onReload,
  onBusy,
  scope = "transfers",
}: {
  mailboxId: string
  reading: ReadingStatus
  disabled: boolean
  onReload: () => Promise<void>
  onBusy: (value: boolean) => void
  scope?: "transfers" | "all"
}) {
  const cacheKey = `mailbox-history:${mailboxId}:${scope}:${reading.permissionVersion}:${reading.lunaAvailable}`
  const [resumed] = useState(() => savedHistory(cacheKey))
  const [expanded, setExpanded] = useState(scope === "all" || !!resumed)
  const [until, setUntil] = useState(
    () => resumed?.until ?? new Date().toISOString()
  )
  const [running, setRunning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [progress, setProgress] = useState<HistoryProgress | null>(
    resumed?.progress ?? null
  )
  const [error, setError] = useState<string | null>(null)
  const stop = useRef(false)
  const active = useRef(false)
  const mounted = useRef(true)
  const formId = useId()
  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ReadingHistoryWindow>({
    resolver: zodResolver(readingHistoryWindow),
    defaultValues: resumed?.window ?? {
      months: "1",
      sinceMonth: todayKey(new Date(until)).slice(0, 7),
    },
  })
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stop.current = true
    }
  }, [])
  const [period, sinceMonth] = useWatch({
    control,
    name: ["months", "sinceMonth"],
  })
  const custom = scope === "all" && period === "custom"
  const anchor = new Date(until)
  const months = custom
    ? historyMonths(anchor, sinceMonth ?? "")
    : Number(period)
  const validMonths = Number.isSafeInteger(months) && months > 0
  const start = validMonths ? historyBoundary(anchor, months, custom) : null
  const finished = progress?.next === months
  const luna = reading.mode !== "rules" && reading.lunaAvailable
  const unavailable = reading.mode === "luna" && !reading.lunaAvailable
  function persist(current: HistoryProgress) {
    try {
      sessionStorage.setItem(
        cacheKey,
        JSON.stringify({
          until,
          window: { months: period, sinceMonth },
          progress: current,
        })
      )
    } catch {}
  }
  async function submit() {
    if (active.current || disabled || unavailable || finished || !validMonths)
      return
    active.current = true
    stop.current = false
    setRunning(true)
    setStopping(false)
    setError(null)
    onBusy(true)
    let current = progress ?? {
      next: 0,
      examined: 0,
      pending: 0,
      created: 0,
      skipped: 0,
    }
    setProgress(current)
    persist(current)
    try {
      let working = false
      while (
        current.next < months &&
        (!stop.current || working) &&
        mounted.current
      ) {
        const response = await fetch("/api/email-connection/reading/history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            readingHistory.parse({
              mailboxId,
              permissionVersion: reading.permissionVersion,
              mode: reading.mode,
              useLuna: luna,
              externalTransfers: reading.externalTransfers,
              scope,
              monthOffset:
                scope === "all" ? months - 1 - current.next : current.next,
              until,
              ...(custom ? { sinceMonth } : {}),
            })
          ),
        })
        if (!response.ok)
          throw new Error(
            await financeResponseError(
              response,
              response.status === 403
                ? "No tienes permiso para revisar el historial de este correo."
                : "No se pudo leer este mes. Puedes reintentar desde aquí."
            )
          )
        const result:
          | { working: true }
          | {
              examined: number
              pending: number
              created: number
              skipped: number
            } = await response.json()
        if ("working" in result) {
          working = true
          continue
        }
        working = false
        current = {
          next: current.next + 1,
          examined: current.examined + result.examined,
          pending: current.pending + result.pending,
          created: current.created + (result.created ?? 0),
          skipped: current.skipped + (result.skipped ?? 0),
        }
        persist(current)
        if (mounted.current) setProgress(current)
      }
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "No se pudo leer este mes. Puedes reintentar desde este bloque."
        )
    } finally {
      if (mounted.current) {
        try {
          await onReload()
        } catch {
          setError(
            "La lectura terminó, pero no se pudieron actualizar los avisos. Vuelve a abrir Lectura de avisos."
          )
        }
        setRunning(false)
        setStopping(false)
        onBusy(false)
      }
      active.current = false
    }
  }
  if (!expanded)
    return (
      <div>
        <Button
          type="button"
          variant="link"
          disabled={disabled}
          onClick={() => {
            if (!progress) setUntil(new Date().toISOString())
            setExpanded(true)
          }}
          className="min-h-11 px-0 text-left whitespace-normal"
        >
          Buscar avisos anteriores
        </Button>
        {disabled && (
          <p className="text-caption text-ink-3">
            Guarda o deshaz tus cambios antes de consultar el historial.
          </p>
        )}
      </div>
    )
  return (
    <ModalSection
      title={
        scope === "all"
          ? "Recuperar avisos que faltan"
          : "Buscar avisos anteriores"
      }
      plain
    >
      <form
        id={formId}
        onSubmit={(event) => void handleSubmit(submit)(event)}
        className="flex min-w-0 flex-col gap-3"
      >
        <FinanceField id={`${formId}-months`} label="Período a revisar">
          <Controller
            control={control}
            name="months"
            render={({ field }) => (
              <Select
                value={field.value}
                disabled={running || disabled || Boolean(progress)}
                onValueChange={field.onChange}
              >
                <SelectTrigger
                  id={`${formId}-months`}
                  className="min-h-11 w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">Un mes</SelectItem>
                  <SelectItem value="3">Tres meses</SelectItem>
                  <SelectItem value="12">Doce meses</SelectItem>
                  {scope === "all" && (
                    <SelectItem value="custom">
                      Desde un mes anterior
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
            )}
          />
        </FinanceField>
        {custom && (
          <FinanceField
            id={`${formId}-since`}
            label="Desde qué mes"
            error={errors.sinceMonth?.message}
          >
            <Controller
              control={control}
              name="sinceMonth"
              render={({ field }) => (
                <fieldset
                  aria-invalid={Boolean(errors.sinceMonth)}
                  disabled={running || disabled || Boolean(progress)}
                >
                  <MonthPicker
                    id={`${formId}-since`}
                    withYear
                    historyOnly
                    current={currentPeriod(anchor)}
                    period={
                      field.value
                        ? {
                            year: Number(field.value.slice(0, 4)),
                            month: Number(field.value.slice(5, 7)),
                          }
                        : currentPeriod(anchor)
                    }
                    onSelect={(year, month) =>
                      field.onChange(
                        `${year}-${String(month).padStart(2, "0")}`
                      )
                    }
                    describedBy={
                      errors.sinceMonth ? `${formId}-since-error` : undefined
                    }
                    className="min-h-11 w-full justify-start rounded-lg border px-3 font-normal"
                  />
                </fieldset>
              )}
            />
          </FinanceField>
        )}
        <p className="text-callout text-ink-2">
          {start
            ? `Desde el ${formatHistoryDate(todayKey(start))} hasta el `
            : "Hasta el "}
          {formatHistoryDate(todayKey(anchor))}.
        </p>
        <p className="text-callout text-ink-2">
          {scope === "all"
            ? "Solo se agregarán los gastos y pagos que falten. Se conservan tus ediciones y conciliaciones. Los abonos quedan por revisar."
            : "Busca transferencias para revisar. No crea movimientos ni cambia saldos."}
        </p>
        {scope === "all" && reading.externalTransfers && (
          <p className="text-callout text-ink-2">
            Incluye comprobantes de transferencias de otros bancos autorizados.
          </p>
        )}
        {luna && (
          <p className="text-callout text-warning">
            Luna usará créditos para enviar a OpenAI palabras y etiquetas de los
            avisos de este período.{" "}
            {reading.lunaContext
              ? "También enviará solo la frase de la operación con datos personales ocultos, según tu permiso activo."
              : "La frase de la operación no se enviará porque el permiso opcional está apagado."}
          </p>
        )}
        {reading.mode === "both" && !reading.lunaAvailable && (
          <p className="text-callout text-warning">
            Luna no está disponible. La búsqueda usará las reglas.
          </p>
        )}
        {unavailable && (
          <p className="text-callout text-warning">
            Pide a quien administra Luca Plan que configure OpenAI o elige
            Reglas antes de buscar avisos anteriores.
          </p>
        )}
        {error && (
          <p role="alert" className="text-callout text-destructive">
            {error}
          </p>
        )}
        {(running || progress) && (
          <div role="status" className="flex flex-col gap-2">
            <p className="text-callout font-semibold">
              {running
                ? `Revisando mes ${Math.min((progress?.next ?? 0) + 1, months)} de ${months}`
                : finished
                  ? "Revisión terminada"
                  : "Revisión en pausa"}
            </p>
            <div
              role="progressbar"
              aria-label="Meses revisados"
              aria-valuemin={0}
              aria-valuemax={months}
              aria-valuenow={progress?.next ?? 0}
              className="h-2 overflow-hidden bg-track"
            >
              <span
                className="block h-full bg-primary"
                style={{ width: `${((progress?.next ?? 0) / months) * 100}%` }}
              />
            </div>
            <p className="text-callout text-ink-2">
              {progress?.next ?? 0} de {months} meses revisados.{" "}
              {progress?.examined ?? 0} avisos examinados.{" "}
              {progress?.pending ?? 0} nuevos avisos por revisar.
              {scope === "all" && (
                <>
                  {" "}
                  {progress?.created ?? 0} movimientos recuperados.{" "}
                  {progress?.skipped ?? 0} avisos omitidos.
                </>
              )}
            </p>
          </div>
        )}
        <div className="flex flex-col gap-2">
          {running ? (
            <Button
              type="button"
              variant="secondary"
              disabled={stopping}
              onClick={() => {
                stop.current = true
                setStopping(true)
              }}
              className="min-h-11 whitespace-normal"
            >
              {stopping ? "Terminando este mes…" : "Parar al terminar este mes"}
            </Button>
          ) : (
            <>
              {!finished && (
                <Button
                  type="submit"
                  form={formId}
                  disabled={disabled || unavailable || !validMonths}
                  className="min-h-11 whitespace-normal"
                >
                  {progress
                    ? "Continuar búsqueda"
                    : scope === "all"
                      ? "Importar avisos que faltan"
                      : "Buscar avisos anteriores"}
                  {luna ? " con Luna" : ""}
                </Button>
              )}
              {progress && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() => {
                    setProgress(null)
                    setError(null)
                    setUntil(new Date().toISOString())
                    try {
                      sessionStorage.removeItem(cacheKey)
                    } catch {}
                  }}
                  className="min-h-11 whitespace-normal"
                >
                  Elegir otra búsqueda
                </Button>
              )}
            </>
          )}
        </div>
      </form>
    </ModalSection>
  )
}
