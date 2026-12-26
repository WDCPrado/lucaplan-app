import type { Metadata } from "next"
import { LegalPage } from "@/components/landing/legal-page"

export const metadata: Metadata = {
  title: "Términos y Condiciones | Luca Plan",
}

export default function TerminosPage() {
  return <LegalPage doc="terminos" />
}
