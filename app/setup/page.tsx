import { redirect } from "next/navigation"
import { connection } from "next/server"
import { isInstallationEmpty } from "@/arch/v1/infrastructure/database/prisma/setup-deps"
import { SetupFlow } from "@/components/setup/setup-flow"

export const metadata = { title: "Instalación · Luca Plan" }

export default async function SetupPage() {
  await connection()
  if (!(await isInstallationEmpty())) redirect("/login")
  return (
    <SetupFlow
      outlookRedirectUri={
        process.env.OUTLOOK_REDIRECT_URI ||
        `${process.env.BETTER_AUTH_URL ?? "http://localhost:3000"}/api/email-connection/callback`
      }
    />
  )
}
