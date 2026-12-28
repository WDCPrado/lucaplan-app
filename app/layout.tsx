import localFont from "next/font/local"
import type { Metadata, Viewport } from "next"

import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { ServiceWorkerRegistration } from "@/components/pwa/service-worker-registration"
import { PwaRefresh } from "@/components/pwa/pwa-refresh"
import { Toaster } from "@/components/ui/sonner"
import { cn } from "@/lib/utils"

const fontSans = localFont({
  src: "../public/fonts/PlusJakartaSans.woff2",
  weight: "200 800",
  variable: "--font-jakarta",
})

const fontDisplay = localFont({
  src: "../public/fonts/BricolageGrotesque.woff2",
  weight: "200 800",
  variable: "--font-bricolage",
})

const fontMono = localFont({
  src: "./fonts/GeistMono.woff2",
  weight: "400 500",
  variable: "--font-geist-mono",
})

export const metadata: Metadata = {
  metadataBase: new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000"),
  title: "Luca Plan | Presupuestos mensuales",
  description:
    "Planifica cada mes con presupuestos claros, pagos recurrentes y conexión bancaria por correo.",
  openGraph: {
    title: "Luca Plan | Presupuestos mensuales",
    description: "Tu plan, mes a mes.",
    images: ["/og-lucaplan.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: "Luca Plan | Presupuestos mensuales",
    description: "Tu plan, mes a mes.",
    images: ["/og-lucaplan.png"],
  },
  icons: {
    icon: [{ url: "/icons/icon-32.png?v=2", sizes: "32x32", type: "image/png" }],
    apple: [
      {
        url: "/icons/apple-touch-icon.png?v=2",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  appleWebApp: {
    capable: true,
    title: "Luca Plan",
    statusBarStyle: "default",
  },
}

export const viewport: Viewport = {
  viewportFit: "cover",
  interactiveWidget: "overlays-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#224ADF" },
    { media: "(prefers-color-scheme: dark)", color: "#1B315F" },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="es"
      suppressHydrationWarning
      data-scroll-behavior="smooth"
      className={cn(
        "font-sans antialiased",
        fontSans.variable,
        fontDisplay.variable,
        fontMono.variable
      )}
    >
      <body>
        {process.env.NODE_ENV !== "production" && (
          <div
            aria-hidden
            className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center pt-[env(safe-area-inset-top)]"
          >
            <span className="rounded-b-md bg-success px-2 pb-0.5 text-caption font-semibold text-success-foreground">
              local
            </span>
          </div>
        )}
        <ThemeProvider>
          <div data-vaul-drawer-wrapper className="min-h-dvh">
            {children}
          </div>
          <Toaster
            richColors={true}
            position="top-center"
            mobileOffset={{ top: "calc(env(safe-area-inset-top) + 8px)" }}
          />
          <ServiceWorkerRegistration />
          <PwaRefresh />
        </ThemeProvider>
      </body>
    </html>
  )
}
