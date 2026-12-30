"use client"

import { useLayoutEffect, useRef } from "react"
import type { AccountDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import { useIsMobile } from "@/hooks/use-mobile"
import { AccountCard, type BalanceView } from "./account-card"

const SHEET_EASE = "cubic-bezier(0.32, 0.72, 0, 1)"

type Look = {
  rect: DOMRect
  fontSize: string
  paddingTop: string
  paddingBottom: string
}
type Flight = { clone: HTMLElement; land: () => void }

let current: Flight | null = null

const amount = (card: HTMLElement) =>
  card.querySelector<HTMLElement>(".text-title")

function look(card: HTMLElement): Look {
  const title = amount(card)
  const { paddingTop, paddingBottom } = getComputedStyle(card)
  return {
    rect: card.getBoundingClientRect(),
    fontSize: title ? getComputedStyle(title).fontSize : "",
    paddingTop,
    paddingBottom,
  }
}

function restingLook(card: HTMLElement): Look {
  const panel = card.closest<HTMLElement>("[data-modal-id]")
  if (!panel) return look(card)
  panel.style.animation = "none"
  const resting = look(card)
  panel.style.animation = ""
  return resting
}

function fly(
  card: HTMLElement,
  from: Look,
  to: Look,
  duration: number,
  onLand: () => void
) {
  const clone = card.cloneNode(true) as HTMLElement
  clone.inert = true
  clone.classList.add("card-flight")
  clone.style.opacity = "1"
  clone.style.left = `${to.rect.left}px`
  clone.style.top = `${to.rect.top}px`
  document.body.append(clone)

  const frame = ({ rect, paddingTop, paddingBottom }: Look) => ({
    transform: `translate(${rect.left - to.rect.left}px, ${rect.top - to.rect.top}px)`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    minHeight: "0px",
    paddingTop,
    paddingBottom,
  })
  const timing = { duration, easing: SHEET_EASE, fill: "both" as const }
  const flight = clone.animate([frame(from), frame(to)], timing)
  amount(clone)?.animate(
    [{ fontSize: from.fontSize }, { fontSize: to.fontSize }],
    timing
  )

  const land = () => {
    if (current?.clone !== clone) return
    current = null
    flight.onfinish = null
    clone.remove()
    onLand()
  }
  flight.onfinish = land
  current = { clone, land }
}

export function FlyingAccountCard({
  account,
  view,
  open,
}: {
  account: AccountDTO
  view?: BalanceView
  open: boolean
}) {
  const slot = useRef<HTMLDivElement>(null)
  const isMobile = useIsMobile()
  const duration = isMobile ? 500 : 360

  useLayoutEffect(() => {
    const card = slot.current?.querySelector<HTMLElement>(".account-card")
    const origin = document.querySelector<HTMLElement>(
      ".wallet-card[data-front] .account-card"
    )
    if (
      !open ||
      !card ||
      !origin ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return

    const start = current ? look(current.clone) : look(origin)
    current?.land()
    card.style.opacity = "0"
    origin.style.opacity = "0"
    fly(card, start, restingLook(card), duration, () => {
      card.style.opacity = ""
    })

    return () => {
      const from = look(current?.clone ?? card)
      current?.land()
      if (!origin.isConnected) return
      card.style.opacity = "0"
      fly(card, from, look(origin), duration * 0.8, () => {
        origin.style.opacity = ""
      })
    }
  }, [open, duration])

  return (
    <div ref={slot}>
      <AccountCard account={account} view={view} />
    </div>
  )
}
