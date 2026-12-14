// Desde la raíz: node scripts/generate-pwa-icons.ts (librsvg e ImageMagick, solo para regenerar).
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { LOGO_PATH } from "../lib/logo.ts"

const root = join(import.meta.dirname, "..")
const icons = join(root, "public/icons")
mkdirSync(icons, { recursive: true })

function icon(file: string, size: number, scale: number, badge = false) {
  // El centro geométrico de la marca es (15, 16). En maskable los vértices
  // más alejados quedan dentro del círculo seguro de radio 12,8.
  const input = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
    ${badge ? "" : '<rect width="32" height="32" fill="#0a1020"/>'}
    <path d="${LOGO_PATH}" fill="${badge ? "white" : "#96b5ff"}"
      transform="translate(16 16) scale(${scale}) translate(-15 -16)"/>
  </svg>`
  execFileSync(
    "rsvg-convert",
    ["-w", String(size), "-h", String(size), "-o", join(icons, file)],
    { input }
  )
}

icon("icon-32.png", 32, 0.9)
icon("apple-touch-icon.png", 180, 0.72)
icon("icon-192.png", 192, 0.72)
icon("icon-512.png", 512, 0.72)
icon("icon-512-maskable.png", 512, 0.62)
icon("badge-96.png", 96, 0.9, true)
execFileSync("magick", [
  join(icons, "icon-512.png"),
  "-define",
  "icon:auto-resize=48,32,16",
  join(root, "app/favicon.ico"),
])

// La vista sin conexión se guarda sola. Necesita la marca dentro del HTML.
const offline = join(root, "public/offline.html")
writeFileSync(
  offline,
  readFileSync(offline, "utf8").replace(
    /<path id="logo" d="[^"]*"/,
    `<path id="logo" d="${LOGO_PATH}"`
  )
)

// La vista compartida reutiliza la portada renderizada. El SVG es solo el original de imprenta.
const wallet = execFileSync(
  "magick",
  [join(root, "public/wallet/00.webp"), "-resize", "600x", "png:-"],
  { maxBuffer: 4_000_000 }
)
const preview = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1200" height="630">
  <rect width="1200" height="630" fill="#0a1020"/>
  <path d="${LOGO_PATH}" fill="#96b5ff" transform="translate(76 65) scale(1.25)"/>
  <g font-family="Liberation Sans, sans-serif" fill="#f0f4ff" font-weight="700">
    <text x="130" y="98" font-size="35" letter-spacing="-1">Luca Plan</text>
    <g font-size="96" letter-spacing="-4">
      <text x="72" y="270">¿Cuánto te</text>
      <text x="72" y="373">queda para</text>
      <text x="72" y="476" fill="#96b5ff">gastar?</text>
    </g>
  </g>
  <image x="576" y="42" width="600" height="546" xlink:href="data:image/png;base64,${wallet.toString("base64")}"/>
</svg>`
execFileSync("rsvg-convert", ["-o", join(root, "public/og-lucaplan.png")], {
  input: preview,
})
