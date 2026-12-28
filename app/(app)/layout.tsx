import { headers } from "next/headers"
import { redirect } from "next/navigation"

import { auth } from "@/arch/v1/infrastructure/auth/auth"
import { todayKey } from "@/lib/finance-format"
import { getBudgetPeriod } from "@/arch/v1/application/finance-use-cases/budget-period-use-cases"
import { periodOfDay, periodRange } from "@/arch/shared/billing-cycle"
import { financeDeps } from "@/arch/v1/presentation/finance/finance-http"
import { dataDeletionRepository } from "@/arch/v1/infrastructure/database/prisma/data-deletion.infrastructure"
import { AppFrame } from "@/components/finance/app-shell"
import { CardCalendarProvider } from "@/components/finance/card-calendar"
import { AppearanceProvider } from "@/components/appearance-provider"
import { appearanceScript } from "@/lib/appearance"
import { getUserSettingsState } from "@/arch/v1/application/user-use-cases/user-settings-use-cases"
import { pendingPolicyNotice } from "@/arch/v1/application/user-use-cases/policy-notice-use-cases"
import { userSettingsDeps } from "@/arch/v1/infrastructure/database/prisma/user-settings.infrastructure"

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) redirect("/login")

  const userId = session.user.id
  // El período en curso, como lo calcula el Inicio: el marco lo muestra en el MonthNav deshabilitado
  // de las vistas sin selector de mes.
  const { mode, overrides, holidays } = await getBudgetPeriod(financeDeps, userId)
  const now = periodOfDay(todayKey(), mode, overrides, holidays)
  const [{ settings, stored }, deletion, policyNotice] =
    await Promise.all([
      getUserSettingsState(userSettingsDeps, userId),
      dataDeletionRepository.findPending(userId),
      pendingPolicyNotice(userSettingsDeps, userId, session.user.createdAt),
    ])

  const label = session.user.name || session.user.email || "Usuario"
  return (
    <AppearanceProvider initial={settings} stored={stored}>
      {/* Tema y preferencias heredadas del usuario sobre <html> antes de pintar la app (ver lib/appearance.ts).
          Corre en la carga del documento; en una navegación del cliente React no ejecuta scripts
          (queda inerte, y en desarrollo React lo avisa en consola) y ahí los aplica
          AppearanceProvider antes de pintar. */}
      <script
        dangerouslySetInnerHTML={{ __html: appearanceScript(settings, stored) }}
      />
      <CardCalendarProvider calendar={{ overrides, holidays }}>
        <AppFrame
          user={{
            name: session.user.name ?? "",
            initial: label.charAt(0).toUpperCase(),
            email: session.user.email,
            deletionDate: deletion?.scheduledFor.toISOString() ?? null,
          }}
          policyNotice={policyNotice}
          currentPeriod={{
            ...now,
            cycleRange:
              mode === "card_cycle"
                ? periodRange(now.year, now.month, mode, overrides, holidays)
                : undefined,
          }}
        >
          {children}
        </AppFrame>
      </CardCalendarProvider>
    </AppearanceProvider>
  )
}
