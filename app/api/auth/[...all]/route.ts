import { toNextJsHandler } from "better-auth/next-js"
import { auth } from "@/arch/v1/infrastructure/auth/auth"
import { plainLocalCookies } from "@/arch/v1/infrastructure/auth/login-code"
import { withPluginAuthRequest } from "@/arch/v1/infrastructure/auth/plugin-request"

const handlers = toNextJsHandler(auth)
export const POST = (request: Request) =>
  withPluginAuthRequest(async () => plainLocalCookies(request, await handlers.POST(request)))
export const GET = (request: Request) =>
  withPluginAuthRequest(async () => plainLocalCookies(request, await handlers.GET(request)))
