"use client"

import { useId, useState } from "react"
import { ChevronRight, Settings2 } from "lucide-react"
import type { CategoryDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { Button } from "@/components/ui/button"
import {
  ModalActions,
  ModalSection,
  ResponsiveModal,
  modalActionRow,
} from "@/components/ui/responsive-modal"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { CategoryModal } from "./category-modal"
import { CategoryIcon } from "./category-icons"
import { CardFace } from "./account-card"
import { Segmented } from "./segmented"
import { FinanceField } from "./finance-form-field"
import { mailboxLabel } from "./email-mailbox-options"
import { ReadingHistorySection } from "./mailbox-reading-history"
import type { OutlookStatus } from "./outlook-bank-connection"

export type ReviewConfigurationContext = {
  categories: CategoryDTO[]
  period: { year: number; month: number; mode: "calendar" | "card_cycle" }
  remainingToAllocate?: number | null
}

export function ReviewConfiguration({
  configuration,
  status,
  disabled,
  onReload,
}: {
  configuration: ReviewConfigurationContext
  status: OutlookStatus
  disabled: boolean
  onReload: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState("accounts")
  const [busy, setBusy] = useState(false)
  const [editCategory, setEditCategory] = useState<
    CategoryDTO | null | undefined
  >(undefined)
  const [selected, setSelected] = useState("")
  const mailboxId = useId()
  const mailboxes = status.mailboxes.filter((mailbox) =>
    mailbox.banks.some((bank) => bank.bankId && !bank.pendingSetup)
  )
  const mailbox = mailboxes.find((item) => item.id === selected) ?? mailboxes[0]
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="press flex min-h-11 w-full items-center gap-3 py-2 text-left hover:bg-secondary disabled:opacity-45"
      >
        <Settings2 aria-hidden className="size-5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block text-callout font-semibold text-primary">
            Revisar configuración
          </span>
          <span className="block text-caption text-ink-2">
            Cuentas, categorías y avisos que faltan
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
      </button>
      <ResponsiveModal
        title="Revisar configuración"
        open={open}
        onOpenChange={setOpen}
        dismissible={!busy}
      >
        <div className="flex min-w-0 flex-col gap-5">
          <Segmented
            label="Pasos de la configuración"
            value={step}
            onChange={setStep}
            disabled={busy}
            options={[
              { value: "accounts", label: "Cuentas" },
              { value: "categories", label: "Categorías" },
              { value: "history", label: "Avisos" },
            ]}
          />
          <div
            hidden={step !== "accounts"}
            className={`${step === "accounts" ? "flex" : "hidden"} min-w-0 flex-col gap-4`}
          >
            <p className="text-callout text-ink-2">
              Puedes ajustar tus categorías y recuperar avisos sin borrar lo que
              ya tienes.
            </p>
            <ModalSection title="Cuentas vinculadas">
              <ul className="divide-y divide-border">
                {mailboxes.flatMap((item) =>
                  item.banks
                    .filter((bank) => bank.bankId && !bank.pendingSetup)
                    .map((bank) => (
                      <li
                        key={bank.id}
                        className="flex min-w-0 flex-col gap-2 px-4 py-3"
                      >
                        {bank.cards?.length ? (
                          bank.cards.map((card) => (
                            <CardFace
                              key={card.id}
                              bankName={bank.bankName}
                              accountType={card.accountType}
                              last4={card.last4}
                              digitsKind={card.digitsKind}
                            />
                          ))
                        ) : (
                          <p className="font-semibold">{bank.bankName}</p>
                        )}
                        <p className="text-caption wrap-anywhere text-ink-2">
                          {mailboxLabel(item, status)}
                        </p>
                      </li>
                    ))
                )}
              </ul>
            </ModalSection>
            <p className="text-caption text-ink-3">
              Para vincular otra cuenta o cambiar su correo, vuelve a Mis bancos
              en Conectar banco.
            </p>
          </div>
          <div
            hidden={step !== "categories"}
            className={`${step === "categories" ? "flex" : "hidden"} min-w-0 flex-col gap-4`}
          >
            <ModalSection
              title="Tus categorías"
              action={
                <Button
                  type="button"
                  variant="link"
                  disabled={busy}
                  onClick={() => setEditCategory(null)}
                  className="min-h-11"
                >
                  Crear categoría
                </Button>
              }
              footer="Los movimientos conservarán su categoría si le cambias el nombre."
            >
              {configuration.categories.length ? (
                <ul className="divide-y divide-border">
                  {configuration.categories.map((category) => (
                    <li key={category.id}>
                      <button
                        type="button"
                        className={modalActionRow}
                        onClick={() => setEditCategory(category)}
                      >
                        <CategoryIcon
                          icon={category.icon}
                          color={category.color ?? undefined}
                          size={20}
                        />
                        <span className="min-w-0 flex-1 wrap-anywhere">
                          {category.name}
                        </span>
                        <ChevronRight aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-3 text-callout text-ink-2">
                  Todavía no hay categorías. Puedes crear la primera aquí.
                </p>
              )}
            </ModalSection>
          </div>
          <div
            hidden={step !== "history"}
            className={`${step === "history" ? "flex" : "hidden"} min-w-0 flex-col gap-4`}
          >
            {mailbox && (
              <>
                {mailboxes.length > 1 ? (
                  <FinanceField id={mailboxId} label="Correo a recuperar">
                    <Select
                      value={mailbox.id}
                      onValueChange={setSelected}
                      disabled={busy}
                    >
                      <SelectTrigger
                        id={mailboxId}
                        className="min-h-11 w-full text-left whitespace-normal [&_[data-slot=select-value]]:break-all"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {mailboxes.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {mailboxLabel(item, status)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FinanceField>
                ) : (
                  <p className="text-callout wrap-anywhere text-ink-2">
                    {mailboxLabel(mailbox, status)}
                  </p>
                )}
                {mailboxes.map((item) => (
                  <div key={item.id} hidden={item.id !== mailbox.id}>
                    {item.status === "active" && item.reading ? (
                      <ReadingHistorySection
                        key={`${item.id}-${item.reading.mode}-${item.reading.externalTransfers}-${item.reading.lunaAvailable}`}
                        mailboxId={item.id}
                        reading={item.reading}
                        scope="all"
                        disabled={busy}
                        onReload={onReload}
                        onBusy={setBusy}
                      />
                    ) : (
                      <p className="text-callout text-warning">
                        Revisa la conexión de este correo en Correos y permisos
                        antes de recuperar avisos.
                      </p>
                    )}
                  </div>
                ))}
              </>
            )}
          </div>
          {step !== "history" && (
            <ModalActions
              primary={{
                label:
                  step === "accounts"
                    ? "Revisar categorías"
                    : "Recuperar avisos",
                onClick: () =>
                  setStep(step === "accounts" ? "categories" : "history"),
              }}
            />
          )}
          <CategoryModal
            key={editCategory?.id ?? "new-configuration-category"}
            open={editCategory !== undefined}
            onOpenChange={(next) => {
              if (!next) setEditCategory(undefined)
            }}
            period={configuration.period}
            category={editCategory}
            remainingToAllocate={configuration.remainingToAllocate}
            allowDelete={false}
          />
        </div>
      </ResponsiveModal>
    </>
  )
}
