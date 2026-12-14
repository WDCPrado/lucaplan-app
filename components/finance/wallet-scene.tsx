"use client"

import Image from "next/image"
import { useRef } from "react"
import { gsap } from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { useGSAP } from "@gsap/react"

gsap.registerPlugin(ScrollTrigger, useGSAP)

const last = 24
const frameUrl = (frame: number) =>
  `/wallet/${String(frame).padStart(2, "0")}.webp`

// Los fotogramas ya traen luz y perspectiva. No hace falta un contexto WebGL
// ni un bucle de render cuando la persona deja de desplazarse.
export function WalletScene() {
  const scene = useRef<HTMLDivElement>(null)
  const object = useRef<HTMLDivElement>(null)
  const poster = useRef<HTMLImageElement>(null)
  const film = useRef<HTMLCanvasElement>(null)

  useGSAP(
    () => {
      const canvas = film.current
      const cover = poster.current
      const ctx = canvas?.getContext("2d")
      const connection = (
        navigator as Navigator & { connection?: { saveData?: boolean } }
      ).connection
      if (!canvas || !cover || !ctx || connection?.saveData) return
      const media = gsap.matchMedia()
      const stage = scene.current
      const wallet = object.current
      if (stage && wallet) {
        media.add(
          "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
          () => {
            gsap.set(wallet, {
              transformPerspective: 1050,
              transformOrigin: "50% 60%",
            })
            const options = { duration: 0.46, ease: "power3.out" }
            const tiltX = gsap.quickTo(wallet, "rotationX", options)
            const tiltY = gsap.quickTo(wallet, "rotationY", options)
            const translate = gsap.quickTo(wallet, "xPercent", options)
            function move(event: PointerEvent) {
              if (event.pointerType !== "mouse") return
              const box = (
                event.currentTarget as HTMLElement
              ).getBoundingClientRect()
              const x = (event.clientX - box.left) / box.width - 0.5
              const y = (event.clientY - box.top) / box.height - 0.5
              tiltX(-y * 15)
              tiltY(x * 21)
              translate(x * 4)
            }
            function reset() {
              tiltX(0)
              tiltY(0)
              translate(0)
            }
            stage.addEventListener("pointermove", move)
            stage.addEventListener("pointerleave", reset)
            window.addEventListener("blur", reset)
            return () => {
              stage.removeEventListener("pointermove", move)
              stage.removeEventListener("pointerleave", reset)
              window.removeEventListener("blur", reset)
            }
          }
        )
      }
      media.add("(prefers-reduced-motion: no-preference)", () => {
        const frames = new Map<number, HTMLImageElement>()
        let current = 0

        const draw = (i: number) => {
          if (i === 0) {
            canvas.hidden = true
            cover.style.visibility = ""
            return
          }
          const image = frames.get(i)
          if (!image?.naturalWidth) return
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          ctx.drawImage(image, 0, 0)
          canvas.hidden = false
          cover.style.visibility = "hidden"
        }

        function load(i: number) {
          if (i < 1 || i > last || frames.has(i)) return
          const image = new window.Image()
          frames.set(i, image)
          image.onload = () => {
            if (current === i) draw(i)
          }
          image.src = frameUrl(i)
        }

        ScrollTrigger.create({
          trigger: scene.current,
          start: "top 14%",
          end: () => "+=" + cover.clientHeight * 0.52,
          onUpdate({ progress, direction }) {
            const i = Math.round(progress * last)
            if (i === current) return
            current = i
            load(i)
            draw(i)
            for (let n = 1; n <= 4; n++) load(i + n * direction)
          },
        })
        return () => {
          for (const image of frames.values()) image.onload = null
          draw(0)
        }
      })
      return () => media.revert()
    },
    { scope: scene }
  )

  return (
    <div
      ref={scene}
      aria-hidden="true"
      className="relative aspect-[1.1] w-full select-none"
    >
      <div
        ref={object}
        className="pointer-events-none relative [filter:drop-shadow(0_1.5rem_1.25rem_rgb(5_16_44/0.22))]"
      >
        <Image
          ref={poster}
          src={frameUrl(0)}
          alt=""
          width={1320}
          height={1200}
          preload
          unoptimized
          draggable={false}
          className="w-full"
        />
        <canvas
          ref={film}
          width={880}
          height={800}
          hidden
          className="absolute inset-0 w-full"
        />
      </div>
    </div>
  )
}
