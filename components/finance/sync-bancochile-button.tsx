"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { Button } from "@/components/ui/button"
import { OwnTransfersEntry } from "./own-transfers/own-transfers-entry"
import {
  OutlookBankConnection,
  type OutlookStatus,
} from "./outlook-bank-connection"

export function SyncBancoChileButton({
  outlookResult,
  outlookReason,
}: {
  outlookResult?: string | null
  outlookReason?: string | null
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [outlookStatus, setOutlookStatus] = useState<OutlookStatus | null>(null)
  const [locked, setLocked] = useState(false) // importación inicial en curso: no cerrar el modal
  const callbackHandled = useRef(false)

  async function openModal() {
    setOpen(true)
    try {
      const res = await fetch("/api/email-connection/status", {
        cache: "no-store",
      })
      setOutlookStatus(await res.json())
    } catch {
      setOutlookStatus({
        providers: [],
        mailboxes: [],
        availableBanks: [],
      })
    }
  }

  // El callback OAuth es un sistema externo a React: al volver, abre una sola vez el paso correcto
  // y limpia los parámetros para que un refresh posterior no reabra el modal.
  useEffect(() => {
    if (!outlookResult || callbackHandled.current) return
    callbackHandled.current = true
    void openModal()
    if (outlookResult === "error")
      toast.error(
        `No se pudo conectar Outlook${outlookReason ? ` (${outlookReason})` : ""}`
      )
    router.replace("/dashboard", { scroll: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- evento único del callback OAuth
  }, [outlookResult, outlookReason])

  async function reloadOutlook() {
    const res = await fetch("/api/email-connection/status", {
      cache: "no-store",
    })
    if (res.ok) setOutlookStatus(await res.json())
    router.refresh()
  }

  return (
    <>
      <Button
        variant="link"
        onClick={openModal}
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
      >
        {/* Los bancos que aún no se pueden conectar los nombra OutlookBankConnection al pie de su
            lista de bancos, junto a los que sí. */}
        <div>
          <OutlookBankConnection
            status={outlookStatus}
            onReload={reloadOutlook}
            onImportingChange={setLocked}
          />
        </div>
        {!locked && <OwnTransfersEntry />}
      </ResponsiveModal>
    </>
  )
}
