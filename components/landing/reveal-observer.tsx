"use client"

import { useEffect } from "react"

export function RevealObserver() {
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.setAttribute("data-entered", "")
        observer.unobserve(entry.target)
      }
    })
    document.querySelectorAll("[data-story]").forEach((element) => {
      if (element.getBoundingClientRect().top >= window.innerHeight)
        observer.observe(element)
    })
    return () => observer.disconnect()
  }, [])
  return null
}
