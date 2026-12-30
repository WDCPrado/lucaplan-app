import { isIP } from "node:net"
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth"
import type { DemoEnv } from "../../../../lib/pr-demo.ts"
import { createRateWindow } from "../../../shared/rate-window.ts"

const TOKENS_PER_MINUTE = 120
const MAX_CLIENTS = 1000

function network(ip: string) {
  if (isIP(ip) === 4) return ip
  const [left, right] = new URL(`http://[${ip}]`).hostname
    .slice(1, -1)
    .split("::")
    .map((side) => side.split(":").filter(Boolean))
  const zeros = Array(8 - left.length - (right?.length ?? 0)).fill("0")
  const groups = [...left, ...zeros, ...(right ?? [])]
  const mappedIPv4 = groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff"
  return groups.slice(0, mappedIPv4 ? 8 : 4).join(":")
}

export function createTokenLimit(env: DemoEnv = process.env) {
  const perClient = createRateWindow(TOKENS_PER_MINUTE, 60_000)
  const rejected = new WeakSet<Request>()
  return {
    rateLimit: {
      customRules: {
        "/oauth2/token": (request, rule) => {
          const ip = env.RAILWAY_ENVIRONMENT_NAME && request.headers.get("x-real-ip")
          if (!ip || !isIP(ip) || ip.includes("%")) return rule
          const client = network(ip)
          if (!perClient.has(client) && perClient.size() >= MAX_CLIENTS) return rule
          if (!perClient.take(client)) rejected.add(request)
          return false
        },
      },
    } satisfies BetterAuthOptions["rateLimit"],
    plugin: {
      id: "token-limit",
      onRequest: async (request) =>
        rejected.has(request)
          ? {
              response: Response.json(
                { message: "Demasiadas renovaciones seguidas. Espera un minuto." },
                { status: 429, headers: { "Retry-After": "60" } }
              ),
            }
          : undefined,
    } satisfies BetterAuthPlugin,
  }
}
