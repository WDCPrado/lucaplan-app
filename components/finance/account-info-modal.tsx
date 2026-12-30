"use client"

import { DISCONNECT_BANK } from "@/lib/bank-setup-guidance"
import { formatMoney } from "@/lib/finance-format"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import { cn } from "@/lib/utils"
import * as React from "react"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { FileCheck } from "lucide-react"
import {
  ModalDangerRow,
  ModalSection,
  modalActionRow,
  ResponsiveModal,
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
import { BalanceViewSwitch, type BalanceView } from "./account-card"
import { FlyingAccountCard } from "./flying-account-card"
import { OwnTransfersEntry } from "./own-transfers/own-transfers-entry"
import {
  ReconcileStatementModal,
  snapshotLabel,
} from "./reconciliation/reconcile-statement-modal"
import { AccountActivity } from "./account-activity"
import type { AccountDTO, TransactionDTO } from "@/arch/v1/application/finance-use-cases/finance-read"

export function AccountInfoModal({
  account: selected,
  transactions,
  periodName,
  onOpenTx,
  onOpenChange,
  children,
}: {
  account: AccountDTO | null
  transactions: TransactionDTO[]
  periodName: string
  onOpenTx: (tx: TransactionDTO) => void
  children?: React.ReactNode
  onOpenChange: (o: boolean) => void
}) {
  const router = useRouter()
  const [account, setAccount] = useState(selected)
  if (selected && selected !== account) setAccount(selected)
  const [view, setView] = useState<BalanceView>("bank")
  if (!selected && view !== "bank") setView("bank")
  const [reconciling, setReconciling] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [disconnectError, setDisconnectError] = useState<string | null>(null)
  const connected = !!account && account.provider !== "manual"
  const canReconcile =
    connected &&
    (account?.accountType === "checking" ||
      account?.accountType === "credit_card")

  async function disconnect() {
    if (!account) return
    setDisconnecting(true)
    setDisconnectError(null)
    try {
      const res = await fetch("/api/email-connection/disconnect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bankId: account.bankId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
      }
      if (!res.ok || data.ok !== true) {
        setDisconnectError(data.error ?? "No se pudo desconectar el banco")
        return
      }
      onOpenChange(false)
      router.refresh()
    } catch {
      setDisconnectError("No se pudo desconectar el banco")
    } finally {
      setDisconnecting(false)
    }
  }

  return (
    <ResponsiveModal
      open={selected !== null}
      onOpenChange={onOpenChange}
      title={account?.accountType === "credit_card" ? "Gastos de la tarjeta" : "Movimientos de la cuenta"}
    >
      {account && (
        <div className="flex flex-col gap-6">
          {!!account.thirdParty?.reserved && <BalanceViewSwitch value={view} onChange={setView} />}
          <div className="flex flex-col gap-2">
            <FlyingAccountCard account={account} view={view} open={selected !== null} />
            {view === "bank" && !!account.thirdParty?.unreflected && (
              <p className="text-caption text-ink-2">
                Incluye {formatMoney(account.thirdParty.unreflected, account.currency as CurrencyCode)} que registraste a mano.
                {canReconcile && " Falta confirmarlo con la cartola; los demás movimientos del banco aparecen al conciliar."}
              </p>
            )}
          </div>

          <AccountActivity
            key={`gastos-${account.id}`}
            accountId={account.id}
            transactions={transactions}
            periodName={periodName}
            onOpenTx={onOpenTx}
          />

          <OwnTransfersEntry key={account.id} accountId={account.id} />

          {canReconcile && (
            <ModalSection
              footer={
                account.reconciledUntil
                  ? `Conciliada hasta ${snapshotLabel(account.reconciledUntil)}.`
                  : "Aún sin conciliar. Revisas las diferencias antes de cambiar algo."
              }
            >
              <button
                type="button"
                onClick={() => setReconciling(true)}
                className={cn(modalActionRow, "font-semibold text-primary")}
              >
                <FileCheck aria-hidden className="size-5 shrink-0" />
                Conciliar cartola
              </button>
            </ModalSection>
          )}

          {connected && (
            <div className="flex flex-col gap-1.5">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <ModalDangerRow disabled={disconnecting}>
                    {disconnecting ? "Desconectando…" : "Desconectar banco"}
                  </ModalDangerRow>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      ¿Desconectar {account.bankName}?
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      {DISCONNECT_BANK}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      onClick={disconnect}
                    >
                      Desconectar
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              {disconnectError && (
                <p
                  role="alert"
                  className="text-center text-callout text-destructive"
                >
                  {disconnectError}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {account && (
        <ReconcileStatementModal
          accountId={account.id}
          open={reconciling}
          onOpenChange={setReconciling}
        />
      )}
      {children}
    </ResponsiveModal>
  )
}
