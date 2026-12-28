import type { MetadataRoute } from "next"

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    scope: "/",
    name: "Luca Plan",
    short_name: "Luca Plan",
    description:
      "Planifica cada mes con presupuestos claros y tus movimientos bancarios en un solo lugar.",
    start_url: "/dashboard",
    display: "standalone",
    orientation: "natural",
    lang: "es-CL",
    background_color: "#0A1020",
    theme_color: "#0A1020",
    icons: [
      { src: "/icons/icon-192.png?v=2", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png?v=2", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-512-maskable.png?v=2",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  }
}
