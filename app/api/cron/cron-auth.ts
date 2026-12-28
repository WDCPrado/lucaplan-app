import { timingSafeEqual } from "node:crypto"

export function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  const supplied =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? ""
  if (!secret || supplied.length !== secret.length) return false
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))
}
