import type { Metadata } from "next"
import { LegalPage } from "@/components/landing/legal-page"

export const metadata: Metadata = {
  title: "Política de Privacidad | Luca Plan",
}

export default function PrivacidadPage() {
  return <LegalPage doc="privacidad" />
}
