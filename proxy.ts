import { NextResponse, type NextRequest } from "next/server"
import { getSessionCookie } from "better-auth/cookies"

const PUBLIC_ROUTES = [
  "/",
  "/login",
  "/setup",
  "/reset-password",
  "/.well-known",
  "/plugin/consent",
  "/privacidad",
  "/terminos",
]

const LANDING_ONLY = process.env.NEXT_PUBLIC_LANDING_ONLY === "true"

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const isPublicAsset = /\.[^/]+$/.test(pathname)
  const isPublic =
    isPublicAsset ||
    PUBLIC_ROUTES.some((p) => pathname === p || pathname.startsWith(`${p}/`))

  if (pathname === "/" && getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/dashboard", request.url))
  }

  if (LANDING_ONLY && !isPublic && !getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/", request.url))
  }
  if (!isPublic && !getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/login", request.url))
  }
  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
}
