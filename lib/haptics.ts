"use client"

let iosLabel: HTMLLabelElement | null = null

function iosHaptic() {
  if (!iosLabel) {
    iosLabel = document.createElement("label")
    iosLabel.ariaHidden = "true"
    iosLabel.style.display = "none"
    const input = document.createElement("input")
    input.type = "checkbox"
    input.setAttribute("switch", "")
    iosLabel.appendChild(input)
    document.body.appendChild(iosLabel)
  }
  iosLabel.click()
}

const PATTERNS: Record<
  "light" | "medium" | "heavy" | "success" | "error",
  number | number[]
> = {
  light: 10,
  medium: 25,
  heavy: [30, 40, 30],
  success: [12, 60, 24],
  error: [50, 70, 50],
}

export function haptic(style: keyof typeof PATTERNS = "light") {
  if (typeof window === "undefined") return
  try {
    if (!navigator.vibrate?.(PATTERNS[style])) iosHaptic()
  } catch {
    // ponytail: sin haptics no se rompe nada — silencio deliberado
  }
}
