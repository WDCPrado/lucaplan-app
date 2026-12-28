"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { emailCallbackError } from "@/lib/email-callback-error"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { Button } from "@/components/ui/button"
import { OwnTransfersEntry } from "./own-transfers/own-transfers-entry"
import {
  OutlookBankConnection,
  SOURCE_LINK_KEY,
  type OutlookStatus,
} from "./outlook-bank-connection"

export function SyncBancoChileButton({
  outlookResult,
  outlookReason,
  pendingTransfers = 0,
}: {
  outlookResult?: string | null
  outlookReason?: string | null
  pendingTransfers?: number
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [outlookStatus, setOutlookStatus] = useState<OutlookStatus | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [resumeLinkId, setResumeLinkId] = useState<string | null>(null)
  const [locked, setLocked] = useState(false) // importación inicial en curso: no cerrar el modal
  const callbackHandled = useRef(false)
  const latestRequest = useRef(0)

  async function loadStatus() {
    const request = ++latestRequest.current
    setLoadError(false)
    try {
      const res = await fetch("/api/email-connection/status", {
        cache: "no-store",
      })
      if (!res.ok) throw new Error()
      const status: OutlookStatus = await res.json()
      if (request === latestRequest.current) setOutlookStatus(status)
    } catch {
      if (request === latestRequest.current) {
        setOutlookStatus(null)
        setLoadError(true)
      }
    }
  }

  function openModal(linkId: string | null) {
    setResumeLinkId(linkId)
    setOutlookStatus(null)
    setOpen(true)
    void loadStatus()
  }

  // El callback OAuth es un sistema externo a React: al volver, abre una sola vez el paso correcto
  // y limpia los parámetros para que un refresh posterior no reabra el modal.
  useEffect(() => {
    if (!outlookResult || callbackHandled.current) return
    callbackHandled.current = true
    // Solo se retoma el selector. Autorizar un correo nunca confirma el cambio.
    let linkId = null
    try {
      linkId = sessionStorage.getItem(SOURCE_LINK_KEY)
      sessionStorage.removeItem(SOURCE_LINK_KEY)
    } catch {
      // Sin almacenamiento local se puede abrir el selector desde el banco.
    }
    openModal(outlookResult === "error" ? null : linkId)
    if (outlookResult === "error")
      toast.error(emailCallbackError(outlookReason))
    router.replace("/dashboard", { scroll: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- evento único del callback OAuth
  }, [outlookResult, outlookReason])

  async function reloadOutlook() {
    setResumeLinkId(null)
    await loadStatus()
    router.refresh()
  }

  return (
    <>
      <Button
        type="button"
        variant="link"
        onClick={() => openModal(null)}
        className="gap-1 px-0 text-callout hover:bg-transparent hover:underline"
      >
        <Plus aria-hidden />
        Conectar banco
      </Button>

      <ResponsiveModal
        open={open}
        onOpenChange={setOpen}
        dismissible={!locked}
        title="Conectar banco"
        className="wrap-anywhere"
      >
        {loadError ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-callout text-destructive">
              No se pudieron cargar tus bancos y correos.
            </p>
            <Button type="button" variant="secondary" onClick={loadStatus}>
              Reintentar
            </Button>
            <OwnTransfersEntry pending={pendingTransfers} />
          </div>
        ) : (
          <OutlookBankConnection
            status={outlookStatus}
            resumeLinkId={resumeLinkId}
            onReload={reloadOutlook}
            onImportingChange={setLocked}
          >
            {/* Conserva el diálogo abierto cuando el escaneo cambia el orden de las filas. */}
            <OwnTransfersEntry key="own-transfers" pending={pendingTransfers} />
          </OutlookBankConnection>
        )}
      </ResponsiveModal>
    </>
  )
}
