import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export function Phone({
  header,
  children,
  className,
}: {
  header: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-96 flex-col overflow-hidden rounded-[2.25rem] border-[0.5rem] border-hero-ink bg-background shadow-(--shadow-float)",
        className
      )}
    >
      <div className="cobalt bg-background px-5 pt-6 pb-5 text-foreground">{header}</div>
      <div className="min-h-0 flex-1 px-5 py-4">{children}</div>
    </div>
  )
}

export function PhoneFigure({ label, amount, note }: { label: string; amount: string; note?: string }) {
  return (
    <>
      <p className="text-title font-semibold">{label}</p>
      <p className="font-heading text-[2.75rem] leading-none font-semibold tracking-[-0.03em] whitespace-nowrap text-remaining">
        {amount}
      </p>
      {note && <p className="mt-1.5 text-callout text-ink-2">{note}</p>}
    </>
  )
}
