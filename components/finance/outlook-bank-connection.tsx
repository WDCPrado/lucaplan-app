"use client"

import { useCallback, useEffect, useId, useRef, useState } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import {
  Check,
  CircleAlert,
  ChevronDown,
  ChevronRight,
  Loader,
  Mail,
  Plus,
  RefreshCw,
  RotateCw,
} from "lucide-react"
import { toast } from "sonner"
import { haptic } from "@/lib/haptics"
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  ResponsiveModal,
  ModalActions,
  ModalDangerRow,
  ModalSection,
  modalActionRow,
  modalRow,
} from "@/components/ui/responsive-modal"
import { FinanceField } from "./finance-form-field"
import { DateTimePicker } from "./date-picker"
import type { EmailSourceChange } from "@/arch/v1/domain/finance/email-connection.domain"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import { useMoneyInput } from "@/hooks/use-money-input"
import { cardBackground, type CardVariant } from "@/lib/bank-cards"
import { CardFace, CardLogo } from "./account-card"
import {
  confirmBlocker,
  DISCONNECT_BANK,
  plural,
  proposedChecking,
  refComplete,
  scanGuidance,
  type ScanCandidate,
  type SetupForm,
} from "@/lib/bank-setup-guidance"
import { formatMoney, monthName } from "@/lib/finance-format"
import { pollScan, type ScanProgress } from "@/lib/email-scan-poll"
import { importStep } from "@/lib/import-progress"
import { cn } from "@/lib/utils"
import { ImportProgressTimeline } from "./import-progress-timeline"
import { COMING_SOON_BANKS } from "@/lib/coming-soon-banks"
import {
  ChangeSource,
  ConflictRows,
  mailboxLabel,
  OptionRows,
  ProviderPicker,
  ProviderSetupHelp,
  type Instrument,
  type Conflict,
  type SourceActions,
} from "./email-mailbox-options"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// Estado de la conexión en DOS niveles: los correos autorizados y, dentro de cada uno, los bancos
// que alimenta. La autorización es del correo (un token, una suscripción); el snapshot y los
// omitidos son de cada banco.
export type OutlookBankDTO = {
  id: string // id del vínculo correo↔banco
  bankProvider: string
  bankId: string | null // null mientras el banco está en setup
  bankName: string // nombre del catálogo + etiqueta
  label: string | null
  pendingSetup: boolean
  skippedCount: number
  instruments?: Instrument[]
  cards?: { id: string; accountType: string; last4: string | null; digitsKind: "card" | "account"; confirmedAt: string | null }[]
  suggestedMailboxId?: string | null
}

export type OutlookMailboxDTO = {
  id: string
  emailProvider: string // clave del proveedor; el nombre visible sale de OutlookStatus.providers
  emailAddress: string
  status: string
  lastSyncedAt: string | null
  lastError: string | null
  discardedCount: number
  webhookActive: boolean
  banks: OutlookBankDTO[]
}

export type OutlookStatus = {
  // Catálogo de proveedores de correo con si el servidor tiene credenciales de cada uno. Se ofrece
  // conectar solo los configurados; la lista completa sirve además para nombrar el proveedor de un
  // buzón ya conectado.
  providers: { key: string; name: string; configured: boolean }[]
  mailboxes: OutlookMailboxDTO[]
  availableBanks: { key: string; name: string }[]
}

type Scan = {
  candidates: ScanCandidate[]
  conflicts?: Conflict[]
  totalMessages: number
  expenseCount: number
  internalCount: number
  // Movimientos que el banco refiere solo como "tu cuenta principal", sin número: no producen
  // candidato, pero sí se importan si el usuario confirma UNA cuenta corriente.
  primaryCheckingCount: number
  skippedCount: number
  since: string // primer día del mes desde el que se escanea (ISO)
  bankName: string
  debitOnly?: boolean // el banco no tiene sobregiro ni tarjetas de crédito que configurar
}
export type CheckingForm = {
  ref: string
  cash: number
  hasOverdraft: boolean
  overdraftLimit: number
  overdraftAvailable: number
  movementCount?: number
}
export type CardForm = {
  id: string
  last4: string
  national: boolean
  nationalLimit: number
  nationalAvailable: number
  international: boolean
  internationalLimit: number
  internationalAvailable: number
  movementCount?: number
}

const nowLocal = () => {
  const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

// Lo que el formulario le muestra al usuario (qué se le propone, los avisos y qué le falta) vive
// en lib/, para que se pruebe sin montar la UI.
const formOf = (
  checking: CheckingForm | null,
  cards: CardForm[],
  debitOnly?: boolean
): SetupForm => ({
  debitOnly,
  checkingRef: checking ? checking.ref : null,
  cards: cards.map((card) => ({
    ref: card.last4,
    national: card.national,
    international: card.international,
  })),
})

// Mes en que parte la ventana escaneada, en la voz de la app: "julio de 2026". Vacío si el escaneo no lo trae.
function scanMonthLabel(sinceIso: string): string {
  const since = new Date(sinceIso)
  if (Number.isNaN(since.getTime())) return ""
  const name = monthName(since.getUTCMonth() + 1).toLowerCase()
  return name ? `${name} de ${since.getUTCFullYear()}` : ""
}

const bucketInvalid = (limit: number, available: number) =>
  available < 0 || available > limit

function snapshotInvalid(checking: CheckingForm | null, cards: CardForm[]) {
  return Boolean(
    (checking?.hasOverdraft &&
      bucketInvalid(checking.overdraftLimit, checking.overdraftAvailable)) ||
    cards.some(
      (card) =>
        (card.national &&
          bucketInvalid(card.nationalLimit, card.nationalAvailable)) ||
        (card.international &&
          bucketInvalid(card.internationalLimit, card.internationalAvailable))
    )
  )
}

// Ventana que el refresco manual vuelve a leer, además de las novedades del delta. Corta a
// propósito: cada relectura baja los avisos del banco CON cuerpo, y un mes de compras diarias son
// cientos de correos en cada toque del botón. Para ir más atrás, el endpoint acepta su propia
// fecha (hasta 90 días).
const REPROCESO_DIAS = 7
const FULL_ACCOUNT_MIN = 5
const FULL_ACCOUNT_MAX = 34
export const SOURCE_LINK_KEY = "luca-plan:change-email-source"

export function OutlookBankConnection({
  status,
  onReload,
  onImported,
  resumeLinkId,
  onImportingChange,
  inline = false,
  children,
}: {
  children?: React.ReactNode
  status: OutlookStatus | null
  onReload: () => Promise<void>
  onImported?: () => void
  resumeLinkId?: string | null
  // Aviso al padre de que la importación inicial está en curso (para bloquear el cierre del modal).
  onImportingChange?: (v: boolean) => void
  // Fuera de un modal (onboarding): las acciones van en el flujo, al final del contenido, y no se
  // listan los bancos que vienen: ahí la persona conecta el suyo y sigue.
  inline?: boolean
}) {
  const actionsClass = inline ? INLINE_ACTIONS_CLASS : ACTIONS_CLASS
  const [busy, setBusy] = useState(false)
  const [addingBank, setAddingBank] = useState<string | null>(null)
  const [scan, setScan] = useState<
    | (Scan & {
        linkId: string
        suggestedRef?: string
      })
    | null
  >(null)
  const [accountCheck, setAccountCheck] = useState<{
    linkId: string
    ref: string
    conflicts: Conflict[]
  } | null>(null)
  const [snapshotAt, setSnapshotAt] = useState(nowLocal)
  const [checking, setChecking] = useState<CheckingForm | null>(null)
  const [cards, setCards] = useState<CardForm[]>([])
  const [scanError, setScanError] = useState<string | null>(null)
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null)
  const [importing, setImporting] = useState(false)
  const [importStepIdx, setImportStepIdx] = useState(0)
  const scannedLink = useRef<string | null>(null)
  const invalidSnapshot = snapshotInvalid(checking, cards)

  const mailboxes = status?.mailboxes ?? []
  // Solo los que el servidor puede autorizar. El nombre se busca en el catálogo completo: un buzón
  // conectado con un proveedor que después se desconfiguró igual tiene que poder nombrarse.
  const providers = status?.providers ?? []
  const configuredProviders = providers.filter((p) => p.configured)
  const providerName = (key: string) =>
    providers.find((p) => p.key === key)?.name ?? key
  const banks = mailboxes.flatMap((m) =>
    m.banks.map((b) => ({ ...b, mailbox: m }))
  )
  const pending = banks.find((b) => b.pendingSetup) ?? null

  // Renovar el permiso o conectar un destino no debe crear otro vínculo bancario.
  async function connect(
    provider: string,
    bank?: { bankProvider: string; label: string | null },
    sourceLinkId?: string
  ) {
    setBusy(true)
    try {
      const res = await fetch("/api/email-connection/connect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, ...(bank ?? { mailboxOnly: true }) }),
      })
      const data: { ok?: boolean; url?: string; error?: string } =
        await res.json()
      if (!res.ok || !data.url) {
        toast.error(
          data.ok === false
            ? "Revisa la configuración de correo en Ajustes → Integraciones."
            : (data.error ??
                "No se pudo iniciar la conexión. Intenta de nuevo.")
        )
        return
      }
      try {
        if (sourceLinkId) sessionStorage.setItem(SOURCE_LINK_KEY, sourceLinkId)
        else sessionStorage.removeItem(SOURCE_LINK_KEY)
      } catch {
        // Si el navegador bloquea el almacenamiento, se podrá volver a elegir el banco.
      }
      window.location.assign(data.url)
    } catch {
      toast.error("No se pudo conectar el correo. Intenta de nuevo.")
    } finally {
      setBusy(false)
    }
  }

  // Agregar un banco a un correo YA autorizado: sin OAuth, el buzón conserva su autorización.
  async function addBank(
    mailboxId: string,
    bankProvider: string,
    label: string | null
  ) {
    setBusy(true)
    const res = await fetch("/api/email-connection/banks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mailboxId, bankProvider, label }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    if (!res?.ok) {
      setBusy(false)
      haptic("error")
      return toast.error(data?.error ?? "No se pudo agregar el banco")
    }
    setAddingBank(null)
    try {
      await onReload()
    } finally {
      setBusy(false)
    }
  }

  const detect = useCallback(async (linkId: string) => {
    setBusy(true)
    setScanError(null)
    setScanProgress(null)
    try {
      const { ok, data } = await pollScan<Scan & { error?: string }>(
        () =>
          fetch(
            `/api/email-connection/candidates?link=${encodeURIComponent(linkId)}`,
            // El servidor responde a los pocos segundos: más que esto es una conexión muerta.
            { cache: "no-store", signal: AbortSignal.timeout(60_000) }
          ),
        undefined,
        setScanProgress
      )
      if (!ok) {
        setScanError(data.error ?? "No se pudo revisar el correo")
        return
      }
      // Los instrumentos ya reconocidos se revisan por separado. Proponerlos
      // también para el alta impediría importar los demás.
      const candidates = data.candidates.filter(
        (_, index) => !data.conflicts?.some((c) => c.candidateIndex === index)
      )
      const propuesta = proposedChecking({ ...data, candidates })
      const askNumber = data.conflicts?.some(
        (c) => c.kind === "checking" && c.ambiguous
      )
      setAccountCheck(null)
      setScan({ ...data, linkId, suggestedRef: propuesta?.ref || undefined })
      setChecking(
        propuesta || askNumber
          ? {
              ref: propuesta?.ref ?? "",
              cash: 0,
              hasOverdraft: false,
              overdraftLimit: 0,
              overdraftAvailable: 0,
              movementCount: propuesta?.movementCount,
            }
          : null
      )
      setCards(
        candidates
          .filter(
            (c): c is Extract<ScanCandidate, { kind: "credit_card" }> =>
              c.kind === "credit_card"
          )
          .map((c) => ({
            id: crypto.randomUUID(),
            last4: c.last4,
            national: c.currencies.includes("CLP"),
            nationalLimit: 0,
            nationalAvailable: 0,
            international: c.currencies.includes("USD"),
            internationalLimit: 0,
            internationalAvailable: 0,
            movementCount: c.movementCount,
          }))
      )
    } catch {
      setScanError("No se pudo revisar el correo")
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (pending && scannedLink.current !== pending.id) {
      scannedLink.current = pending.id
      void detect(pending.id)
    }
  }, [pending, detect])

  async function checkAccount(linkId: string, ref: string) {
    setBusy(true)
    try {
      const res = await fetch("/api/email-connection/candidates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ linkId, ref }),
      })
      const data: { conflicts?: Conflict[]; error?: string } = await res.json()
      if (!res.ok || !Array.isArray(data.conflicts)) {
        toast.error(data.error ?? "No se pudo comprobar la cuenta.")
        return
      }
      setAccountCheck({ linkId, ref, conflicts: data.conflicts })
    } catch {
      toast.error("No se pudo comprobar la cuenta. Intenta de nuevo.")
    } finally {
      setBusy(false)
    }
  }

  function snapshotBody(linkId: string) {
    return {
      linkId,
      snapshotAt: new Date(snapshotAt).toISOString(),
      checking: checking
        ? {
            ref: checking.ref,
            cash: checking.cash,
            overdraft: checking.hasOverdraft
              ? {
                  limit: checking.overdraftLimit,
                  available: checking.overdraftAvailable,
                }
              : null,
          }
        : null,
      cards: cards.map((card) => ({
        last4: card.last4,
        national: card.national
          ? {
              limit: card.nationalLimit,
              available: card.nationalAvailable,
            }
          : null,
        international: card.international
          ? {
              limit: card.internationalLimit,
              available: card.internationalAvailable,
            }
          : null,
      })),
    }
  }

  // Importación inicial con overlay de pasos: la petición /confirm corre en paralelo mientras el
  // timeline avanza; el paso "Categorizando" espera la respuesta y recién ahí llega a "Listo". El
  // modal queda bloqueado (onImportingChange) para que no se cierre a mitad.
  async function startInitialImport(linkId: string) {
    setImporting(true)
    setImportStepIdx(0)
    onImportingChange?.(true)
    const start = Date.now()
    let resolved = false
    let result: { ok: boolean; errMsg: string | null } = {
      ok: false,
      errMsg: null,
    }
    void fetch("/api/email-connection/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(snapshotBody(linkId)),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        result = {
          ok: res.ok,
          errMsg: res.ok
            ? null
            : (data.error ?? "No se pudieron guardar los saldos"),
        }
      })
      .catch(() => {
        result = { ok: false, errMsg: "No se pudieron guardar los saldos" }
      })
      .finally(() => {
        resolved = true
      })

    // El modal está bloqueado durante la importación ⇒ el componente no se desmonta y el bucle es
    // seguro. Avanza el paso cada ~120ms hasta "Listo" (o corta ante error).
    for (;;) {
      setImportStepIdx(importStep(Date.now() - start, resolved))
      if (resolved && !result.ok) {
        setImporting(false)
        onImportingChange?.(false)
        haptic("error")
        toast.error(result.errMsg ?? "No se pudieron guardar los saldos")
        return
      }
      if (importStep(Date.now() - start, resolved) === 3) break
      await sleep(120)
    }
    await sleep(800) // "Listo" visible un instante antes de cerrar
    setImporting(false)
    onImportingChange?.(false)
    haptic("success")
    toast.success("Banco conectado y movimientos importados")
    setScan(null)
    if (onImported) onImported()
    else await onReload()
  }

  async function changeSource(change: EmailSourceChange) {
    setBusy(true)
    try {
      const res = await fetch("/api/email-connection/source", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      })
      const data: { ok?: boolean; synced?: boolean; error?: string } =
        await res.json()
      if (!res.ok || !data.ok) {
        return data.error ?? "No se pudo cambiar el correo. Intenta de nuevo."
      }
      haptic("success")
      setScan(null)
      if (data.synced) toast.success("Correo actualizado y sincronizado")
      else
        toast.warning(
          "Correo actualizado. Pulsa Sincronizar para reintentar la descarga de avisos."
        )
      await onReload()
      return null
    } catch {
      return "No se pudo comprobar el cambio. Revisa tus correos conectados."
    } finally {
      setBusy(false)
    }
  }

  async function refresh() {
    setBusy(true)
    // Además del delta, relee este último mes de avisos de los bancos vinculados: así vuelven los
    // correos que pasaron por el cursor sin dejar movimiento porque su plantilla aún no se
    // reconocía. La fecha acota el reproceso; el histórico anterior no se toca.
    const since = new Date(
      Date.now() - REPROCESO_DIAS * 86_400_000
    ).toISOString()
    const res = await fetch("/api/email-connection/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ since }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(false)
    if (!res?.ok) {
      haptic("error")
      return toast.error(data?.error ?? "No se pudo sincronizar")
    }
    haptic("success")
    toast.success(`${data?.created ?? 0} movimientos nuevos`)
    await onReload()
  }

  async function disconnect(body: {
    linkId?: string
    mailboxId?: string
    pendingOnly?: true
  }) {
    setBusy(true)
    haptic("heavy")
    const res = await fetch("/api/email-connection/disconnect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null)
    setBusy(false)
    if (!res?.ok) {
      haptic("error")
      if (body.pendingOnly) {
        toast.error("No se pudo cancelar la conexión. Revisa su estado.")
        await onReload()
        return
      }
      return toast.error("No se pudo desconectar")
    }
    toast.success(
      body.pendingOnly
        ? "Conexión cancelada"
        : body.linkId
          ? "Banco desconectado"
          : "Correo desconectado"
    )
    setScan(null)
    await onReload()
  }

  // Importación inicial en curso: el overlay de pasos toma toda la superficie del modal (bloqueado).
  if (importing)
    return (
      <ImportProgressTimeline
        current={importStepIdx}
        bankName={pending?.bankName ?? "tu banco"}
      />
    )

  if (!status)
    return (
      <div role="status" className="flex justify-center py-8">
        <Loader className="size-5 animate-spin text-primary" aria-hidden />
        <span className="sr-only">Cargando la conexión del banco</span>
      </div>
    )
  const sourceActions: SourceActions = {
    status,
    busy,
    resumeLinkId,
    onMove: changeSource,
    onConnect: (provider, linkId) => connect(provider, undefined, linkId),
  }

  // Banco recién agregado: escaneo del mes y snapshot antes de crear nada.
  if (pending) {
    const cancelPending = (
      <DisconnectButton
        busy={busy}
        label="Cancelar conexión"
        title={`¿Cancelar la conexión de ${pending.bankName}?`}
        description={`Se cancelará la configuración en ${mailboxLabel(pending.mailbox, status)}. Aún no se creó ninguna cuenta ni movimiento.`}
        confirmLabel="Cancelar conexión"
        cancelLabel="Volver"
        onConfirm={() => disconnect({ linkId: pending.id, pendingOnly: true })}
      />
    )
    if (scan?.linkId !== pending.id) {
      return (
        <div className="flex flex-col gap-6">
          <ModalSection footer="Aún no se creó ninguna cuenta ni movimiento.">
            <div className={ROW}>
              <Check className="size-5 shrink-0 text-success" aria-hidden />
              <div className="min-w-0">
                <p className="font-semibold wrap-anywhere">
                  {pending.bankName}
                </p>
                <p className="text-callout wrap-anywhere text-muted-foreground">
                  {mailboxLabel(pending.mailbox, status)}
                </p>
              </div>
            </div>
            {scanError ? (
              <Notice icon={CircleAlert} tone="warning" role="alert">
                {scanError}
              </Notice>
            ) : (
              <ScanWaiting
                bankName={pending.bankName}
                progress={scanProgress}
              />
            )}
          </ModalSection>
          {children}
          {cancelPending}
          {scanError && (
            <ModalActions
              primary={{
                label: "Reintentar",
                plain: true,
                icon: RotateCw,
                onClick: () => detect(pending.id),
                disabled: busy,
              }}
              className={actionsClass}
            />
          )}
        </div>
      )
    }
    // Una cuenta libre propuesta por el escaneo ya se comprobó en el servidor.
    // Para el número escrito a mano solo vale la respuesta de ese vínculo y número.
    const askAccountNumber = Boolean(
      checking &&
      checking.ref !== scan.suggestedRef &&
      scan.conflicts?.some((c) => c.kind === "checking" && c.ambiguous)
    )
    const checked =
      askAccountNumber &&
      accountCheck?.linkId === pending.id &&
      accountCheck.ref === checking?.ref
        ? accountCheck
        : null
    const needsFullNumber =
      askAccountNumber && (checking?.ref.length ?? 0) < FULL_ACCOUNT_MIN
    const blockingHint = needsFullNumber
      ? "Escribe el número completo de la cuenta corriente."
      : askAccountNumber && !checked
        ? "Comprueba la cuenta antes de importar."
        : checked?.conflicts.length
          ? scan.debitOnly
            ? "Resuelve la coincidencia para poder importar."
            : "Resuelve la coincidencia o quita la cuenta para importar otras tarjetas."
          : confirmBlocker(formOf(checking, cards, scan.debitOnly))
    // Si comprobamos la cuenta y también apareció una tarjeta del mismo vínculo,
    // basta una confirmación junto al número recién comprobado.
    const conflicts = scan.conflicts?.filter(
      (c) =>
        !checked ||
        (!c.ambiguous && !checked.conflicts.some((v) => v.linkId === c.linkId))
    )
    return (
      <div className="flex flex-col gap-6 wrap-anywhere">
        <ScanSummary scan={scan} bankName={pending.bankName} />
        {conflicts?.length ? (
          <ModalSection
            title="Avisos de otras conexiones"
            footer={`Puedes seguir abajo para configurar una cuenta ${scan.debitOnly ? "" : "o tarjeta "}distinta.`}
          >
            <ConflictRows
              conflicts={conflicts}
              destination={pending.mailbox}
              actions={sourceActions}
            />
          </ModalSection>
        ) : (
          !checked && (
            <ScanGuidance
              scan={scan}
              bankName={pending.bankName}
              checking={checking}
              cards={cards}
            />
          )
        )}
        <SnapshotForm
          bankName={pending.bankName}
          debitOnly={scan.debitOnly}
          accountReview={
            askAccountNumber &&
            checking && (
              <div aria-live="polite">
                {!checked ? (
                  <button
                    type="button"
                    className={ACTION_ROW}
                    disabled={busy || needsFullNumber}
                    onClick={() => checkAccount(pending.id, checking.ref)}
                  >
                    {busy ? "Comprobando…" : "Comprobar cuenta"}
                  </button>
                ) : checked.conflicts.length ? (
                  <ConflictRows
                    conflicts={checked.conflicts}
                    destination={pending.mailbox}
                    actions={sourceActions}
                    checked
                  />
                ) : (
                  <Notice icon={Check}>
                    Esta cuenta está disponible para importar.
                  </Notice>
                )}
              </div>
            )
          }
          snapshotAt={snapshotAt}
          setSnapshotAt={setSnapshotAt}
          checking={checking}
          setChecking={setChecking}
          cards={cards}
          setCards={setCards}
        />
        {/* Por qué la acción está apagada: un disabled sin motivo deja al usuario probando clics.
            El mismo motivo viaja además en el campo que lo causa (aria-describedby), que es donde
            se arregla y donde sí lo alcanza un lector de pantalla. */}
        {blockingHint && <BlockingHint>{blockingHint}</BlockingHint>}
        {children}
        {cancelPending}
        <ModalActions
          primary={{
            label: "Agregar a mi billetera",
            onClick: () => startInitialImport(pending.id),
            disabled: busy || invalidSnapshot || Boolean(blockingHint),
          }}
          className={actionsClass}
        />
      </div>
    )
  }

  // Sin correos conectados: primer OAuth, trayendo el banco elegido.
  if (mailboxes.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <Notice icon={Mail} boxed>
          El permiso es de solo lectura y abarca tu correo, pero solo se importan
          los avisos de tus bancos. Luca Plan no pide la clave del banco ni puede
          enviar o borrar correos.
        </Notice>
        {children}
        {configuredProviders.length === 0 ? (
          <NotConfiguredNotice boxed />
        ) : (
          <FirstBankPicker
            banks={status.availableBanks}
            providers={configuredProviders}
            busy={busy}
            actionsClass={actionsClass}
            showComingSoon={!inline}
            onSubmit={(bankProvider, provider) =>
              connect(provider, { bankProvider, label: null })
            }
          />
        )}
      </div>
    )
  }

  const available = status.availableBanks.filter(
    (bank) => !banks.some((link) => link.bankProvider === bank.key)
  )
  const adding = status.availableBanks.find((bank) => bank.key === addingBank)
  const needsAttention = mailboxes.some(
    (m) => m.status !== "active" || m.lastError
  )
  return (
    <div className="flex min-w-0 flex-col gap-6 wrap-anywhere">
      <p className="text-body text-pretty text-ink-2">
        Con permiso de solo lectura, Luca Plan importa los avisos que tu banco te manda por correo. Nunca te pide la clave del banco.
      </p>
      {banks.length > 0 && (
        <ModalSection
          title="Mis bancos"
          className="divide-y divide-border"
          footer="Confirmado: el saldo que ingresaste al conectar o el de tu última cartola conciliada. Estimado: se calcula con los avisos del banco y puede variar."
        >
          {banks.map((bank) => (
            <div key={bank.id} className="px-4 pt-3.5 pb-1">
              {bank.cards?.length ? (
                <ul className="mb-3 flex flex-col gap-3">
                  {bank.cards.map((card) => (
                    <li key={card.id} className="flex flex-col gap-1">
                      <CardFace bankName={bank.bankName} accountType={card.accountType} last4={card.last4} digitsKind={card.digitsKind} />
                      <span className="text-caption text-ink-2">
                        {card.confirmedAt
                          ? `Saldo confirmado al ${new Date(card.confirmedAt).toLocaleDateString("es-CL", { day: "numeric", month: "long", year: "numeric" })}. Desde entonces, estimado.`
                          : "Saldo estimado, aún sin confirmar."}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-title font-semibold">{bank.bankName}</p>
              )}
              <div className="flex items-start gap-3">
                <p className="min-w-0 flex-1 text-callout text-ink-2">{mailboxLabel(bank.mailbox, status)}</p>
                {bank.mailbox.status === "active" && !bank.mailbox.lastError && !bank.pendingSetup && (
                  <Check aria-label="Conectado" className="size-5 shrink-0 text-success" />
                )}
              </div>
              {bank.mailbox.status !== "active" && (
                <p className="text-caption text-warning">
                  Revisa este correo en «Correos y permisos».
                </p>
              )}
              <div className="-mx-3 flex flex-wrap">
                {bank.bankId && !bank.pendingSetup && (
                  <ChangeSource
                    bank={bank}
                    from={bank.mailbox}
                    actions={sourceActions}
                  />
                )}
                {status.availableBanks.some(
                  (b) => b.key === bank.bankProvider
                ) && (
                  <Button
                    type="button"
                    variant="link"
                    className="min-h-11 px-3"
                    aria-haspopup="dialog"
                    aria-label={`Agregar otra cuenta de ${bank.bankName}`}
                    disabled={busy}
                    onClick={() => setAddingBank(bank.bankProvider)}
                  >
                    Agregar otra cuenta
                  </Button>
                )}
              </div>
            </div>
          ))}
        </ModalSection>
      )}

      {available.length > 0 && (
        <ModalSection
          title={banks.length ? "Conectar otro banco" : "Conectar un banco"}
          footer={!inline ? COMING_SOON : undefined}
        >
          {available.map((bank) => (
            <button
              key={bank.key}
              type="button"
              className={ACTION_ROW}
              aria-haspopup="dialog"
              disabled={busy}
              onClick={() => setAddingBank(bank.key)}
            >
              <BankSwatch name={bank.name} />
              <span className="min-w-0 flex-1 text-foreground">{bank.name}</span>
              <ChevronRight aria-hidden />
            </button>
          ))}
        </ModalSection>
      )}

      <ResponsiveModal
        title={adding?.name ?? "Conectar banco"}
        open={!!adding}
        onOpenChange={(open) => {
          if (!open) setAddingBank(null)
        }}
        dismissible={!busy}
      >
        {adding && (
          <AddBankSection
            key={adding.key}
            bank={adding}
            providers={configuredProviders}
            status={status}
            busy={busy}
            onAdd={addBank}
            onConnect={(bankProvider, label, provider) =>
              connect(provider, { bankProvider, label })
            }
          />
        )}
      </ResponsiveModal>

      <Collapsible>
        <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-3 py-2 text-left hover:bg-secondary">
          <Mail aria-hidden className="size-5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block text-callout font-semibold text-primary">
              Correos y permisos
            </span>
            <span
              className={cn(
                "block text-caption",
                needsAttention ? "text-warning" : "text-ink-2"
              )}
            >
              {needsAttention
                ? "Hay correos que necesitan atención"
                : "Revisar la sincronización o desconectar"}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-ink-3 group-data-[state=open]:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-5 border-t border-rule-strong pt-4">
          {mailboxes.map((mailbox) => (
            <MailboxSection
              key={mailbox.id}
              mailbox={mailbox}
              status={status}
              providerName={providerName(mailbox.emailProvider)}
              canReconnect={configuredProviders.some(
                (p) => p.key === mailbox.emailProvider
              )}
              busy={busy}
              onReconnect={() => connect(mailbox.emailProvider)}
              onDisconnectBank={(bank) => disconnect({ linkId: bank.id })}
              onDisconnect={() => disconnect({ mailboxId: mailbox.id })}
            />
          ))}
        </CollapsibleContent>
      </Collapsible>

      {children}

      <ModalActions
        primary={{
          label: "Sincronizar",
          plain: true,
          icon: RefreshCw,
          onClick: refresh,
          disabled: busy,
        }}
        className={actionsClass}
      />
    </div>
  )
}

// Fila de una lista agrupada (≥44 px) y la variante que es una acción en texto azul.
const ROW = modalRow
const ACTION_ROW = cn(modalActionRow, "font-semibold text-primary")
// Botón de texto dentro de una fila (Desconectar): sin relleno, 44 px de alto.
const TEXT_BUTTON =
  "press h-11 px-3 text-body font-normal hover:bg-transparent dark:hover:bg-transparent"
// Pie de escritorio (en la hoja de móvil van al encabezado): llega a los bordes del contenedor, que
// ya trae el margen de la hoja (ModalFooter lo compensa solo).
const ACTIONS_CLASS = "mt-0"
// Sin modal no hay pie que anclar: los botones quedan en el flujo, sobre el fondo de la página.
const INLINE_ACTIONS_CLASS =
  "static mx-0 mt-0 border-0 bg-transparent px-0 py-0 pb-0 md:pb-0"

function BankSwatch({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="relative block h-7 w-11 shrink-0 overflow-hidden rounded-sm"
      style={{ background: cardBackground(name, "checking") }}
    >
      <CardLogo className="-right-1 -bottom-1 size-6 text-white/25" />
    </span>
  )
}

// Bancos que todavía no se pueden conectar: se nombran al pie de la lista de bancos, que es donde
// la persona busca el suyo.
const COMING_SOON = `Próximamente: ${new Intl.ListFormat("es", {
  type: "conjunction",
}).format(COMING_SOON_BANKS)}.`

function BlockingHint({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-4 text-center text-callout text-muted-foreground">
      {children}
    </p>
  )
}

function NotConfiguredNotice({ boxed = false }: { boxed?: boolean }) {
  return (
    <Notice icon={CircleAlert} boxed={boxed}>
      <ProviderSetupHelp />
    </Notice>
  )
}

const connectionName = z
  .string()
  .trim()
  .min(1, "Escribe un nombre para esta cuenta.")
  .max(24)
const addBankSchema = z.object({ label: connectionName.optional() })

function AddBankSection({
  bank,
  providers,
  status,
  busy,
  onAdd,
  onConnect,
}: {
  bank: OutlookStatus["availableBanks"][number]
  providers: { key: string; name: string }[]
  status: OutlookStatus
  busy: boolean
  onAdd: (mailboxId: string, bankProvider: string, label: string | null) => void
  onConnect: (
    bankProvider: string,
    label: string | null,
    provider: string
  ) => void
}) {
  const uid = useId()
  const links = status.mailboxes.flatMap((m) =>
    m.banks.filter((b) => b.bankProvider === bank.key)
  )
  const available = status.mailboxes.filter(
    (m) =>
      m.status === "active" && !m.banks.some((b) => b.bankProvider === bank.key)
  )
  let number = links.length + 1
  while (links.some((link) => link.label === `Cuenta ${number}`)) number++
  const form = useForm<z.infer<typeof addBankSchema>>({
    resolver: zodResolver(addBankSchema),
    defaultValues: { label: links.length ? `Cuenta ${number}` : undefined },
    mode: "onChange",
  })
  const labelError = form.formState.errors.label?.message

  return (
    <form
      id={uid}
      className="flex min-w-0 flex-col gap-5"
      onSubmit={form.handleSubmit(({ label }, event) => {
        const button = (event?.nativeEvent as SubmitEvent)?.submitter
        if (busy || !(button instanceof HTMLButtonElement)) return
        if (button.name === "provider")
          onConnect(bank.key, label ?? null, button.value)
        if (button.name === "mailbox")
          onAdd(button.value, bank.key, label ?? null)
      })}
    >
      <p className="text-callout text-ink-2">
        {links.length
          ? "Elige el correo que recibe los avisos de la otra cuenta. La actual seguirá conectada."
          : `Elige el correo que recibe los avisos de ${bank.name}.`}
      </p>
      {links.length > 0 && (available.length > 0 || providers.length > 0) && (
        <FinanceField
          id={`${uid}-label`}
          label="Nombre de la otra cuenta"
          error={labelError}
          required
        >
          <Input
            {...form.register("label")}
            id={`${uid}-label`}
            aria-invalid={!!labelError}
            aria-describedby={labelError ? `${uid}-label-error` : undefined}
            required
            disabled={busy}
            maxLength={connectionName.maxLength ?? undefined}
            className="h-11"
            onKeyDown={(e) => {
              // Escribir el nombre no debe elegir un correo por la persona.
              if (e.key === "Enter") e.preventDefault()
            }}
          />
        </FinanceField>
      )}
      {available.length > 0 && (
        <ModalSection
          title="Usar un correo conectado"
          footer="Al elegirlo, Luca Plan buscará los avisos del banco."
        >
          {available.map((m) => (
            <button
              key={m.id}
              type="submit"
              form={uid}
              name="mailbox"
              value={m.id}
              disabled={busy}
              className={ACTION_ROW}
            >
              <span className="min-w-0 flex-1 wrap-anywhere">
                {mailboxLabel(m, status)}
              </span>
              <ChevronRight aria-hidden />
            </button>
          ))}
        </ModalSection>
      )}
      {providers.length > 0 ? (
        <ModalSection
          title="Conectar otro correo"
          footer="En el siguiente paso eliges la dirección y autorizas la lectura de los avisos."
        >
          {providers.map((p) => (
            <button
              key={p.key}
              type="submit"
              form={uid}
              name="provider"
              value={p.key}
              disabled={busy}
              className={ACTION_ROW}
            >
              <Plus aria-hidden /> Continuar con {p.name}
            </button>
          ))}
        </ModalSection>
      ) : (
        <NotConfiguredNotice boxed />
      )}
      {busy && (
        <p role="status" className="text-callout">
          Conectando…
        </p>
      )}
    </form>
  )
}

// Un correo conectado con los bancos que alimenta. El estado de la autorización es del correo y sus
// bancos lo heredan: una sola reconexión los arregla a todos.
function MailboxSection({
  mailbox,
  status,
  onDisconnect,
  providerName,
  canReconnect,
  busy,
  onReconnect,
  onDisconnectBank,
}: {
  mailbox: OutlookMailboxDTO
  status: OutlookStatus
  onDisconnect: () => void
  providerName: string
  canReconnect: boolean // el servidor tiene credenciales del proveedor de ESTE buzón
  busy: boolean
  onReconnect: () => void
  onDisconnectBank: (bank: OutlookBankDTO) => void
}) {
  const active = mailbox.status === "active"
  const statusLabel = active
    ? "Autorización activa"
    : mailbox.status === "reauth_required"
      ? "Requiere reconexión"
      : "Error de sincronización"
  return (
    <ModalSection
      title={
        <span className="block wrap-anywhere">
          {mailboxLabel(mailbox, status)}
        </span>
      }
      footer={`Última sincronización: ${
        mailbox.lastSyncedAt
          ? new Date(mailbox.lastSyncedAt).toLocaleString("es-CL")
          : "pendiente"
      }.${mailbox.webhookActive ? " Avisos automáticos activos." : ""}`}
    >
      <div className={ROW}>
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            active ? "bg-success" : "bg-destructive"
          )}
        />
        <span
          className={cn(
            "min-w-0 flex-1 text-body",
            !active && "text-destructive"
          )}
        >
          {statusLabel}
        </span>
        {/* De qué proveedor es este correo: con varios conectados es lo que los distingue. */}
        <span className="shrink-0 text-callout text-muted-foreground">
          {providerName}
        </span>
      </div>
      {mailbox.lastError && (
        <Notice icon={CircleAlert} tone="warning">
          {mailbox.lastError}
        </Notice>
      )}
      {mailbox.status === "reauth_required" &&
        (canReconnect ? (
          <button
            type="button"
            onClick={onReconnect}
            disabled={busy}
            className={ACTION_ROW}
          >
            <Mail className="size-5 shrink-0" aria-hidden /> Reconectar este
            correo
          </button>
        ) : (
          <NotConfiguredNotice />
        ))}

      {mailbox.banks.map((bank) => (
        <div key={bank.id} className="px-4 pt-2.5 pb-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-semibold wrap-anywhere">{bank.bankName}</span>
          </div>
          <p className="text-caption text-ink-3">
            {plural(bank.skippedCount, "mensaje omitido", "mensajes omitidos")}
          </p>
          <div className="-mx-3 flex flex-wrap">
            <DisconnectBankButton
              busy={busy}
              bank={bank}
              onConfirm={() => onDisconnectBank(bank)}
            />
          </div>
        </div>
      ))}
      <DisconnectButton
        busy={busy}
        label="Desconectar este correo"
        ariaLabel={`Desconectar este correo: ${mailboxLabel(mailbox, status)}`}
        title="¿Desconectar el correo?"
        description={`Dejaremos de leer ${mailboxLabel(mailbox, status)} y ocultaremos las cuentas de sus bancos. Tus movimientos se conservan.`}
        onConfirm={onDisconnect}
      />
    </ModalSection>
  )
}

// Primer correo: se eligen el banco y el proveedor, sin etiqueta ni destino previo.
function FirstBankPicker({
  banks,
  providers,
  busy,
  actionsClass,
  showComingSoon,
  onSubmit,
}: {
  banks: { key: string; name: string }[]
  providers: { key: string; name: string }[] // solo los configurados en el servidor
  busy: boolean
  actionsClass: string
  showComingSoon: boolean
  onSubmit: (bankProvider: string, provider: string) => void
}) {
  const [selected, setSelected] = useState(banks[0]?.key ?? "")
  const [provider, setProvider] = useState(providers[0]?.key ?? "")

  return (
    <>
      {banks.length > 1 ? (
        <ModalSection
          title="¿Cuál es tu banco?"
          footer={showComingSoon ? COMING_SOON : undefined}
        >
          <OptionRows
            options={banks.map((b) => ({ value: b.key, label: b.name }))}
            selected={selected}
            onSelect={setSelected}
          />
        </ModalSection>
      ) : (
        showComingSoon && (
          <p className="px-4 text-caption text-muted-foreground">
            {COMING_SOON}
          </p>
        )
      )}
      <ProviderPicker
        providers={providers}
        selected={provider}
        onSelect={setProvider}
      />
      <ModalActions
        primary={{
          label: `Continuar con ${providers.find((p) => p.key === provider)?.name ?? "el proveedor"}`,
          busy,
          onClick: () => onSubmit(selected, provider),
          disabled: busy || !selected || !provider,
        }}
        className={actionsClass}
      />
    </>
  )
}

// Desconectar un banco no borra nada: deja de leer sus avisos y oculta sus cuentas.
function DisconnectBankButton({
  busy,
  bank,
  onConfirm,
}: {
  busy: boolean
  bank: OutlookBankDTO
  onConfirm: () => void
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          aria-label={`Desconectar banco: ${bank.bankName}`}
          className={cn(TEXT_BUTTON, "text-destructive hover:text-destructive")}
        >
          Desconectar banco
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Desconectar {bank.bankName}?</AlertDialogTitle>
          <AlertDialogDescription>{DISCONNECT_BANK}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            Desconectar
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

// Fila roja al final del contenido que pide confirmación antes de desconectar.
function DisconnectButton({
  busy,
  label,
  title,
  description,
  confirmLabel = "Desconectar",
  cancelLabel = "Cancelar",
  onConfirm,
  ariaLabel,
}: {
  busy: boolean
  label: string
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  onConfirm: () => void
  ariaLabel?: string
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <ModalDangerRow disabled={busy} aria-label={ariaLabel}>
          {label}
        </ModalDangerRow>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function SnapshotForm({
  bankName,
  debitOnly = false,
  accountReview,
  snapshotAt,
  setSnapshotAt,
  checking,
  setChecking,
  cards,
  setCards,
}: {
  bankName: string // el banco que se está configurando: da nombre a cada instrumento
  debitOnly?: boolean
  accountReview?: React.ReactNode
  snapshotAt: string
  setSnapshotAt: (value: string) => void
  checking: CheckingForm | null
  setChecking: (value: CheckingForm | null) => void
  cards: CardForm[]
  setCards: (value: CardForm[]) => void
}) {
  const dateId = useId()
  const askAccountNumber = Boolean(accountReview)
  const updateCard = (id: string, patch: Partial<CardForm>) =>
    setCards(
      cards.map((card) => (card.id === id ? { ...card, ...patch } : card))
    )
  return (
    <div className="flex flex-col gap-6">
      <p className="text-body text-pretty text-ink-2">
        Copia los montos desde la app de tu banco. Desde ahí, Luca Plan sigue con cada aviso.
      </p>
      {checking && (
        <CandidateCard
          bankName={bankName}
          variant="debito"
          typeLabel="Débito"
          digitsKind={debitOnly && !askAccountNumber ? "card" : "account"}
          movementCount={checking.movementCount}
          onRemove={() => setChecking(null)}
          refValue={checking.ref}
          onRef={(ref) => setChecking({ ...checking, ref })}
          refPlaceholder={
            askAccountNumber ? "Número completo" : debitOnly ? "1234" : "Cuenta"
          }
          refLabel={
            askAccountNumber
              ? "Número completo de cuenta"
              : debitOnly
                ? "Últimos 4 de tu tarjeta de débito"
                : "Número de cuenta o últimos 4"
          }
          refMaxLength={
            askAccountNumber ? FULL_ACCOUNT_MAX : debitOnly ? 4 : undefined
          }
          askAccountNumber={askAccountNumber}
        >
          {accountReview}
          <MoneyRow label="Saldo actual (CLP)">
            <MoneyField
              currency="CLP"
              value={checking.cash}
              onValue={(cash) => setChecking({ ...checking, cash })}
              ariaLabel="Saldo actual en pesos"
              kind="primary"
            />
          </MoneyRow>
          {!debitOnly && (
            <SwitchRow
              checked={checking.hasOverdraft}
              onChecked={(hasOverdraft) =>
                setChecking({ ...checking, hasOverdraft })
              }
            >
              Línea de sobregiro
            </SwitchRow>
          )}
          {checking.hasOverdraft && (
            <>
              <MoneyRow label="Cupo total">
                <MoneyField
                  currency="CLP"
                  value={checking.overdraftLimit}
                  onValue={(overdraftLimit) =>
                    setChecking({ ...checking, overdraftLimit })
                  }
                  ariaLabel="Cupo total del sobregiro"
                />
              </MoneyRow>
              <MoneyRow label="Disponible">
                <MoneyField
                  currency="CLP"
                  value={checking.overdraftAvailable}
                  onValue={(overdraftAvailable) =>
                    setChecking({ ...checking, overdraftAvailable })
                  }
                  ariaLabel="Sobregiro disponible"
                />
              </MoneyRow>
              <DerivedUsed
                limit={checking.overdraftLimit}
                available={checking.overdraftAvailable}
                currency="CLP"
              />
            </>
          )}
        </CandidateCard>
      )}
      {cards.map((card) => (
        <CandidateCard
          key={card.id}
          bankName={bankName}
          variant="credito"
          typeLabel="Crédito"
          movementCount={card.movementCount}
          onRemove={() => setCards(cards.filter((c) => c.id !== card.id))}
          refValue={card.last4}
          onRef={(last4) => updateCard(card.id, { last4 })}
          refPlaceholder="1234"
          refLabel="Últimos 4 de la tarjeta"
          refMaxLength={4}
        >
          <BucketEditor
            label="Cupo nacional CLP"
            currency="CLP"
            enabled={card.national}
            onEnabled={(national) => updateCard(card.id, { national })}
            limit={card.nationalLimit}
            available={card.nationalAvailable}
            onLimit={(nationalLimit) => updateCard(card.id, { nationalLimit })}
            onAvailable={(nationalAvailable) =>
              updateCard(card.id, { nationalAvailable })
            }
          />
          <BucketEditor
            label="Cupo internacional USD"
            currency="USD"
            enabled={card.international}
            onEnabled={(international) =>
              updateCard(card.id, { international })
            }
            limit={card.internationalLimit}
            available={card.internationalAvailable}
            onLimit={(internationalLimit) =>
              updateCard(card.id, { internationalLimit })
            }
            onAvailable={(internationalAvailable) =>
              updateCard(card.id, { internationalAvailable })
            }
          />
        </CandidateCard>
      ))}
      {(!checking || !debitOnly) && (
        <ModalSection>
          {!checking && (
            <button
              type="button"
              onClick={() =>
                setChecking({
                  ref: "",
                  cash: 0,
                  hasOverdraft: false,
                  overdraftLimit: 0,
                  overdraftAvailable: 0,
                })
              }
              className={ACTION_ROW}
            >
              <Plus className="size-5 shrink-0" aria-hidden /> Agregar{" "}
              {debitOnly ? "cuenta" : "cuenta corriente"}
            </button>
          )}
          {!debitOnly && (
            <button
              type="button"
              onClick={() =>
                setCards([
                  ...cards,
                  {
                    id: crypto.randomUUID(),
                    last4: "",
                    national: true,
                    nationalLimit: 0,
                    nationalAvailable: 0,
                    international: false,
                    internationalLimit: 0,
                    internationalAvailable: 0,
                  },
                ])
              }
              className={ACTION_ROW}
            >
              <Plus className="size-5 shrink-0" aria-hidden /> Agregar tarjeta
            </button>
          )}
        </ModalSection>
      )}
      <ModalSection
        title="¿De cuándo son estos saldos?"
        footer="Es tu saldo confirmado. Lo anterior a esa hora se importa sin volver a descontarse; lo posterior llega con los avisos y deja un saldo estimado."
      >
        <div className="min-w-0 px-4 py-2">
          <label htmlFor={dateId} className="sr-only">
            Fecha y hora del saldo
          </label>
          <DateTimePicker
            id={dateId}
            value={snapshotAt}
            onChange={setSnapshotAt}
          />
        </div>
      </ModalSection>
    </div>
  )
}

// Controles de saldo dentro de una fila: misma máscara, monedas separadas y alineados a la derecha.
const boxedMoneyInput = "h-12 rounded-md text-title font-semibold md:text-title"
const primaryMoneyInput = boxedMoneyInput

// Input de monto que reutiliza el formateo vigente (CLP entero agrupado, USD con coma y 2
// decimales). `value` solo inicializa; el estado vive en useMoneyInput y se reporta por onValue.
function MoneyField({
  currency,
  value,
  onValue,
  ariaLabel,
  kind = "boxed",
}: {
  currency: CurrencyCode
  value: number
  onValue: (v: number) => void
  ariaLabel: string
  kind?: "boxed" | "primary"
}) {
  const money = useMoneyInput(currency, value)
  return (
    <Input
      inputMode="numeric"
      value={money.display}
      placeholder={currency === "USD" ? "0,00" : "0"}
      aria-label={ariaLabel}
      onChange={(e) => onValue(money.onChange(e.target.value))}
      className={cn(
        "tabular",
        kind === "primary" ? primaryMoneyInput : boxedMoneyInput
      )}
    />
  )
}

// Fila de monto: la etiqueta a la izquierda y el campo a la derecha, con ancho fijo para que las
// cifras de un mismo instrumento queden alineadas.
function MoneyRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5 px-4 py-2">
      <span className="text-callout text-ink-2">{label}</span>
      {children}
    </label>
  )
}

// Interruptor de iOS en una fila: la etiqueta entera lo activa.
function SwitchRow({
  checked,
  onChecked,
  children,
}: {
  checked: boolean
  onChecked: (v: boolean) => void
  children: React.ReactNode
}) {
  const id = useId()
  return (
    <div className="flex min-h-11 items-center gap-3 px-4 py-1.5">
      <label htmlFor={id} className="min-w-0 flex-1 py-1 text-body">
        {children}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChecked} />
    </div>
  )
}

// Cupo de tarjeta de crédito (nacional CLP / internacional USD): interruptor del bucket y, si está
// activo, disponible como dato principal + cupo total; el usado se deriva y solo se muestra.
function BucketEditor({
  label,
  currency,
  enabled,
  onEnabled,
  limit,
  available,
  onLimit,
  onAvailable,
}: {
  label: string
  currency: CurrencyCode
  enabled: boolean
  onEnabled: (v: boolean) => void
  limit: number
  available: number
  onLimit: (v: number) => void
  onAvailable: (v: number) => void
}) {
  return (
    <>
      <SwitchRow checked={enabled} onChecked={onEnabled}>
        {label}
      </SwitchRow>
      {enabled && (
        <>
          <div className="flex [&>label]:first:pr-1.5 [&>label]:last:pl-1.5">
            <MoneyRow label="Disponible">
              <MoneyField
                currency={currency}
                value={available}
                onValue={onAvailable}
                ariaLabel={`Disponible de ${label}`}
                kind="primary"
              />
            </MoneyRow>
            <MoneyRow label="Cupo total">
              <MoneyField
                currency={currency}
                value={limit}
                onValue={onLimit}
                ariaLabel={`Cupo total de ${label}`}
              />
            </MoneyRow>
          </div>
          <DerivedUsed
            limit={limit}
            available={available}
            currency={currency}
          />
        </>
      )}
    </>
  )
}

// Usado derivado de total − disponible (regla del snapshot); nunca se ingresa a mano.
function DerivedUsed({
  limit,
  available,
  currency,
}: {
  limit: number
  available: number
  currency: CurrencyCode
}) {
  if (bucketInvalid(limit, available))
    return (
      <p className="px-4 py-2.5 text-caption font-semibold text-destructive">
        El disponible debe estar entre cero y el cupo total
      </p>
    )
  const used = limit - available
  if (used <= 0) return null
  return (
    <p className="tabular px-4 py-2.5 text-caption text-destructive">
      Usado −{formatMoney(used, currency)}
    </p>
  )
}

// Instrumento propuesto: un grupo por cuenta o tarjeta, con su referencia arriba y sus saldos como
// filas. La persona revisa cada dato antes de confirmar la conexión.
function CandidateCard({
  bankName,
  variant,
  typeLabel,
  movementCount,
  onRemove,
  refValue,
  onRef,
  refPlaceholder,
  refLabel,
  refMaxLength,
  askAccountNumber,
  digitsKind = "card",
  children,
}: {
  bankName: string
  digitsKind?: "card" | "account"
  variant: CardVariant
  typeLabel: string
  movementCount?: number
  onRemove: () => void
  refValue: string
  onRef: (v: string) => void
  refPlaceholder: string
  refLabel: string
  refMaxLength?: number
  askAccountNumber?: boolean
  children: React.ReactNode
}) {
  // Un instrumento sin sus 4 dígitos no se puede crear, pero la cuenta se propone vacía a
  // propósito: marcarla en rojo de entrada culpa al usuario de algo que todavía no hizo. El campo
  // se marca recién cuando lo dejó incompleto, y el motivo viaja con él (aria-describedby) porque
  // la acción deshabilitada no recibe foco y su explicación queda fuera del alcance del teclado.
  const [refTouched, setRefTouched] = useState(false)
  const refInvalid =
    refTouched &&
    (askAccountNumber
      ? refValue.length < FULL_ACCOUNT_MIN
      : !refComplete(refValue))
  const refErrorId = useId()
  return (
    <ModalSection
      title={
        <>
          <span className="sr-only">{typeLabel} de {bankName}</span>
          <CardFace
            aria-hidden
            bankName={bankName}
            accountType={variant === "credito" ? "credit_card" : "checking"}
            last4={refValue}
            digitsKind={digitsKind}
          />
        </>
      }
    >
      <div>
        <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1.5">
          {!askAccountNumber && (
            <span
              aria-hidden
              className="text-body tracking-widest text-muted-foreground"
            >
              ••••
            </span>
          )}
          <Input
            inputMode="numeric"
            maxLength={refMaxLength}
            value={refValue}
            placeholder={refPlaceholder}
            aria-label={refLabel}
            aria-invalid={refInvalid || undefined}
            aria-describedby={refInvalid ? refErrorId : undefined}
            onChange={(e) => onRef(e.target.value.replace(/\D/g, ""))}
            onBlur={() => setRefTouched(true)}
            className={cn(
              "tabular h-11 rounded-md px-3 text-body md:text-body",
              askAccountNumber ? "w-full sm:w-56" : "w-24 tracking-widest"
            )}
          />
          {movementCount ? (
            <span className="text-callout text-muted-foreground">
              {plural(movementCount, "movimiento", "movimientos")}
            </span>
          ) : null}
          {/* Fuera del título: el encabezado se lee solo con el instrumento, y cada «Quitar» dice
              cuál quita. */}
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Quitar ${typeLabel}${refValue ? ` ${refValue}` : ""}`}
            className="press ml-auto min-h-11 shrink-0 rounded-md px-2 font-semibold text-primary hover:bg-primary-soft"
          >
            Quitar
          </button>
        </div>
        {refInvalid && (
          <p
            id={refErrorId}
            className="px-4 pb-2.5 text-callout text-destructive"
          >
            {askAccountNumber
              ? "Escribe el número completo de la cuenta."
              : "Faltan los últimos 4 dígitos."}
          </p>
        )}
      </div>
      {children}
    </ModalSection>
  )
}

// Aviso en línea. Dentro de un grupo (ModalSection) es una fila más; suelto (`boxed`) es un bloque a
// ancho completo en tono: neutro si informa, ámbar si pide una acción. Nunca una píldora.
function Notice({
  icon: Icon,
  tone = "info",
  role,
  boxed = false,
  children,
}: {
  icon: typeof Mail
  // "warning" separa el aviso que pide una acción del texto informativo: mismo bloque, otro peso.
  tone?: "info" | "warning"
  role?: "alert" | "status"
  boxed?: boolean
  children: React.ReactNode
}) {
  const warn = tone === "warning"
  return (
    <div
      role={role}
      className={cn(
        "flex items-start gap-3 py-3 text-callout",
        boxed ? "rounded-md px-3" : "px-4",
        warn ? "text-warning" : "text-ink-2",
        boxed && (warn ? "bg-warning-soft" : "bg-secondary")
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          warn ? "text-warning" : "text-primary"
        )}
      />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  )
}

// La lectura inicial puede pasar del minuto por la cuota de Gmail: muestra los avisos leídos de
// verdad. Sin avance (se están buscando, o el proveedor no lo informa) queda en el primer paso.
export function ScanWaiting({
  bankName,
  progress,
}: {
  bankName: string
  progress: ScanProgress | null
}) {
  const reading = progress && progress.total > 0 ? progress : null
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <div className="flex items-center gap-3">
        <Loader
          className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
          aria-hidden
        />
        <p role="status" className="min-w-0 font-semibold wrap-anywhere">
          {reading ? "Leyendo" : "Buscando"} los avisos de {bankName}
        </p>
      </div>
      {reading && (
        <div className="flex flex-col gap-1.5">
          <div
            role="progressbar"
            aria-label="Avisos leídos"
            aria-valuemin={0}
            aria-valuemax={reading.total}
            aria-valuenow={reading.read}
            aria-valuetext={`${reading.read} de ${reading.total}`}
            className="mx-0.5 h-2.5 -skew-x-[14deg] overflow-hidden bg-track"
          >
            <span
              className="block h-full origin-left bg-primary transition-transform duration-240 ease-(--ease-out) motion-reduce:transition-none"
              style={{ transform: `scaleX(${reading.read / reading.total})` }}
            />
          </div>
          <p className="tabular text-callout text-ink-2">
            {reading.read} de {plural(reading.total, "aviso", "avisos")}
          </p>
        </div>
      )}
      <p className="text-callout text-pretty text-ink-2">
        Suele tardar uno o dos minutos; con muchos avisos, un poco más. Si sales
        de la app, la revisión sigue al volver.
      </p>
    </div>
  )
}

// Qué se leyó y qué salió de ahí. La procedencia —cuántos correos, de qué mes— va junto al dato:
// sin ella, una revisión que llega sin candidatos parece un error de la app.
export function ScanSummary({
  scan,
  bankName,
}: {
  scan: Pick<
    Scan,
    | "expenseCount"
    | "internalCount"
    | "skippedCount"
    | "totalMessages"
    | "since"
  >
  bankName: string
}) {
  const mes = scanMonthLabel(scan.since)
  // Con el buzón sin avisos del banco, "0 correos revisados" cuenta una lectura que no ocurrió.
  const leidos =
    scan.totalMessages === 0
      ? `Sin correos de ${bankName}`
      : `${plural(scan.totalMessages, "correo revisado", "correos revisados")} de ${bankName}`
  return (
    <ModalSection footer={`${leidos}${mes ? ` desde ${mes}` : ""}`}>
      <div className="flex min-h-11 flex-col justify-center px-4 py-2.5">
        <p className="font-semibold">
          {plural(scan.expenseCount, "gasto detectado", "gastos detectados")}
        </p>
        <p className="text-callout text-ink-2">
          {plural(scan.internalCount, "ajuste interno", "ajustes internos")}
          <span className="ml-3 inline-block">
            {plural(scan.skippedCount, "omitido", "omitidos")}
          </span>
        </p>
      </div>
    </ModalSection>
  )
}

// Por qué la revisión llega como llega y qué tiene que hacer el usuario. El texto se decide en
// lib/bank-setup-guidance; acá solo se pinta cuando hay algo que decir.
export function ScanGuidance({
  scan,
  bankName,
  checking,
  cards,
}: {
  scan: Pick<Scan, "totalMessages" | "primaryCheckingCount" | "debitOnly">
  bankName: string
  checking: CheckingForm | null
  cards: CardForm[]
}) {
  // bankName va DESPUÉS del spread: el `scan` de producción trae el suyo y pisaría la prop.
  const aviso = scanGuidance(
    { ...scan, bankName },
    formOf(checking, cards, scan.debitOnly)
  )
  if (!aviso) return null
  return (
    <Notice icon={CircleAlert} tone="warning" boxed>
      {aviso}
    </Notice>
  )
}
