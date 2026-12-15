import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose"

const googleKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs")
)

type PushConfig = {
  audience: string
  account: string
  subscription: string
  key?: CryptoKey | JWTVerifyGetKey
  sync: (address: string) => Promise<void>
}

export async function handleGmailPush(req: Request, config: PushConfig) {
  const token = req.headers
    .get("authorization")
    ?.match(/^Bearer ([^ ]+)$/i)?.[1]
  if (!token || !config.account || !config.audience || !config.subscription)
    return new Response(null, { status: 401 })

  try {
    const { payload } = await jwtVerify(token, config.key ?? googleKeys, {
      issuer: ["accounts.google.com", "https://accounts.google.com"],
      audience: config.audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    })
    if (payload.email !== config.account || payload.email_verified !== true)
      return new Response(null, { status: 401 })
  } catch {
    return new Response(null, { status: 401 })
  }

  if (Number(req.headers.get("content-length")) > 16_384)
    return new Response(null, { status: 413 })

  let address: string
  try {
    const body = await req.json()
    if (body.subscription !== config.subscription)
      return new Response(null, { status: 403 })
    const data = body.message.data
    if (typeof data !== "string" || data.length > 8192)
      return new Response(null, { status: 400 })
    const notice = JSON.parse(Buffer.from(data, "base64url").toString("utf8"))
    if (
      typeof notice.emailAddress !== "string" ||
      !notice.emailAddress.includes("@") ||
      !/^\d+$/.test(String(notice.historyId))
    )
      return new Response(null, { status: 400 })
    address = notice.emailAddress.trim().toLowerCase()
  } catch {
    return new Response(null, { status: 400 })
  }
  try {
    // El aviso solo despierta la sincronización. Su historyId podría saltar avisos anteriores.
    await config.sync(address)
    return new Response(null, { status: 204 })
  } catch {
    // Pub/Sub reintenta si la lectura no llegó a guardar el cursor.
    return new Response(null, { status: 503 })
  }
}
