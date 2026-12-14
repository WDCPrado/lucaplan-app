import Link from "next/link"
import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { cta } from "./landing-data"

export function LandingCtas({
  signupOpen,
  closing = false,
}: {
  signupOpen: boolean
  closing?: boolean
}) {
  const action = signupOpen ? cta.create : cta.enter
  const Arrow = closing ? ArrowUp : ArrowDown
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 sm:gap-x-8">
      <Link
        href={action.href}
        className={cn(buttonVariants(), "h-12 px-4 sm:px-6")}
      >
        {action.label}
        <ArrowRight aria-hidden />
      </Link>
      <a
        href="#plan"
        className="inline-flex min-h-12 items-center gap-2 font-medium underline-offset-4 hover:underline"
      >
        Ver ejemplo
        <Arrow aria-hidden className="size-4" />
      </a>
    </div>
  )
}
