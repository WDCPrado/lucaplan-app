"use client"

import { useEffect, useRef } from "react"

export const prefersReducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches

export function useFirstView<T extends HTMLElement>(onEnter: () => void) {
  const ref = useRef<T>(null)
  const enter = useRef(onEnter)
  useEffect(() => {
    enter.current = onEnter
  })
  useEffect(() => {
    const element = ref.current
    if (!element || !("IntersectionObserver" in window)) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        enter.current()
      },
      { threshold: 0.35 }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return ref
}
