import Link from "next/link"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { cta } from "./landing-data"

export function LandingCtas({
  signupOpen,
}: {
  signupOpen: boolean
}) {
  const action = signupOpen ? cta.create : cta.enter
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 sm:gap-x-8">
      <Link
        href={action.href}
        className={cn(buttonVariants(), "h-13 px-6")}
      >
        {action.label}
      </Link>
      <a
        href="#plan"
        className="inline-flex min-h-12 items-center font-semibold underline underline-offset-4 hover:no-underline"
      >
        Ver ejemplo
      </a>
    </div>
  )
}
