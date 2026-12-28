"use client"

import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { authClient } from "@/lib/auth-client"
import { PROFILE_NAME_MAX, profileNameSchema } from "@/lib/schemas/profile"
import { ModalActions, ResponsiveModal } from "@/components/ui/responsive-modal"
import { DELETION_GRACE_DAYS } from "@/arch/v1/domain/privacy/data-deletion.domain"
import { DataDeletionSection } from "./data-deletion-section"
import { FinanceField } from "./finance-form-field"
import { Input } from "@/components/ui/input"

const NAME_FORM = "profile-name-form"

/** Identidad y nombre de la cuenta; el acceso se verifica por correo. */
export function ProfileSheet({
  open,
  onOpenChange,
  user,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: {
    name: string
    email?: string
    initial: string
    deletionDate?: string | null
  }
}) {
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title="Perfil"
      className="sm:max-w-md"
    >
      <NameForm key={user.name} user={user} onClose={() => onOpenChange(false)}>
        <DataDeletionSection
          scheduledFor={user.deletionDate ?? null}
          graceDays={DELETION_GRACE_DAYS}
        />
      </NameForm>
    </ResponsiveModal>
  )
}

function NameForm({
  user,
  onClose,
  children,
}: {
  onClose: () => void
  children: React.ReactNode // lo que va entre el formulario y su pie fijo
  user: { name: string; email?: string; initial: string }
}) {
  const initialName = user.name
  const router = useRouter()
  const form = useForm({
    resolver: zodResolver(profileNameSchema),
    defaultValues: { name: initialName },
  })
  const { errors, isSubmitting } = form.formState
  const name = useWatch({ control: form.control, name: "name" })
  const dirty = name.trim() !== initialName.trim()

  async function save({ name }: { name: string }) {
    // Sin red, updateUser lanza: cae al mismo mensaje que un rechazo sin texto.
    const res = await authClient.updateUser({ name }).catch(() => null)
    if (!res || res.error) {
      form.setError("root", {
        message: res?.error?.message ?? "No se pudo guardar el nombre.",
      })
      return
    }
    toast.success("Nombre actualizado.")
    router.refresh()
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <form
        id={NAME_FORM}
        onSubmit={form.handleSubmit(save)}
        noValidate
        className="flex min-w-0 flex-col gap-5"
      >
        {user.email && (
          <div className="min-w-0">
            <p className="text-callout font-semibold">Correo de acceso</p>
            <p className="mt-1 wrap-anywhere text-ink-2">{user.email}</p>
          </div>
        )}
        {errors.root && (
          <p
            role="alert"
            className="text-callout wrap-anywhere text-destructive"
          >
            {errors.root.message}
          </p>
        )}
        <FinanceField
          id="profile-name"
          label="Nombre"
          required
          error={errors.name?.message}
        >
          <Input
            {...form.register("name")}
            id="profile-name"
            autoComplete="name"
            inputMode="text"
            maxLength={PROFILE_NAME_MAX}
            required
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? "profile-name-error" : undefined}
          />
        </FinanceField>
      </form>
      {children}
      <ModalActions
        cancel={{ label: "Cancelar", disabled: isSubmitting, onClick: onClose }}
        primary={{
          label: "Guardar",
          form: NAME_FORM,
          busy: isSubmitting,
          disabled: !dirty || isSubmitting,
        }}
      />
    </div>
  )
}
