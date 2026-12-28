"use client"

import { useEffect, useRef, useState } from "react"
import { RotateCcw } from "lucide-react"
import { BrandBars } from "@/components/brand-bars"
import { LogoMark } from "@/components/logo-mark"
import { prefersReducedMotion, useFirstView } from "./use-in-view"

export type PhoneNotice = { title: string; body: string; when: string }

const STEP_MS = 1500

export function NotificationPhone({ notices }: { notices: PhoneNotice[] }) {
  const [shown, setShown] = useState(notices.length)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  function play() {
    clearTimeout(timer.current)
    if (prefersReducedMotion()) return
    const step = (next: number) => {
      setShown(next)
      if (next < notices.length) timer.current = setTimeout(() => step(next + 1), STEP_MS)
    }
    step(0)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  const phone = useFirstView<HTMLDivElement>(play)

  return (
    <div className="flex flex-col items-center gap-4">
      <div ref={phone} className="relative w-full max-w-[21rem]">
        <span aria-hidden className="absolute top-32 -left-1 h-14 w-1 rounded-l-sm bg-hero-ink" />
        <span aria-hidden className="absolute top-50 -left-1 h-14 w-1 rounded-l-sm bg-hero-ink" />
        <span aria-hidden className="absolute top-40 -right-1 h-20 w-1 rounded-r-sm bg-hero-ink" />
        <div className="cobalt relative flex h-[42rem] flex-col overflow-hidden rounded-[3.5rem] border-[0.7rem] border-hero-ink bg-background text-foreground shadow-(--shadow-float) ring-1 ring-rule-strong">
          <BrandBars className="absolute right-10 bottom-0 h-72 w-56 opacity-90" />
          <div aria-hidden className="absolute inset-0 bg-linear-to-t from-hero/70 to-transparent" />
          <span aria-hidden className="absolute top-3 left-1/2 h-8 w-28 -translate-x-1/2 rounded-full bg-black" />
          <div aria-hidden className="relative pt-20 text-center">
            <p className="text-title font-semibold">Miércoles 18 de noviembre</p>
            <p className="font-heading text-[5.5rem] leading-none font-semibold tracking-[-0.04em]">19:42</p>
          </div>
          <ul className="relative mt-auto flex flex-col gap-2 p-3 pb-9">
            {notices
              .slice(0, shown)
              .reverse()
              .map((notice) => (
                <li
                  key={notice.title}
                  className="landing-notice grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-3 rounded-[1.4rem] bg-white/92 p-3 text-hero-ink"
                >
                  <span className="grid size-10 place-items-center rounded-[0.65rem] bg-[#224ADF] text-white">
                    <LogoMark />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-baseline justify-between gap-2">
                      <strong className="min-w-0 text-callout leading-tight font-semibold">{notice.title}</strong>
                      <span className="shrink-0 text-caption">{notice.when}</span>
                    </span>
                    <span className="mt-0.5 block text-callout leading-snug">{notice.body}</span>
                  </span>
                </li>
              ))}
          </ul>
          <span aria-hidden className="absolute bottom-2.5 left-1/2 h-1.5 w-32 -translate-x-1/2 rounded-full bg-white" />
        </div>
      </div>
      <button
        type="button"
        onClick={play}
        className="press inline-flex min-h-11 items-center gap-2 rounded-md px-3 font-semibold text-primary hover:bg-primary-soft motion-reduce:hidden"
      >
        <RotateCcw aria-hidden className="size-4" />
        Repetir
      </button>
    </div>
  )
}
