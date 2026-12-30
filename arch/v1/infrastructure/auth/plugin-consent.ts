import { auth } from "./auth.ts"
import { hasPluginScope } from "../../domain/plugin/plugin.domain.ts"
import { pluginOAuthScopeSchema } from "../../../../lib/schemas/plugin-auth.ts"

export async function verifyPluginConsentQuery(oauthQuery: string) {
  if (!oauthQuery || oauthQuery.length > 12000)
    throw new Error("Solicitud de conexión inválida")
  const query = new URLSearchParams(oauthQuery)
  if (
    query.getAll("client_id").length !== 1 ||
    query.getAll("scope").length !== 1
  )
    throw new Error("Solicitud de conexión inválida")
  const clientId = query.get("client_id")!
  const client = await auth.api.getOAuthClientPublicPrelogin({
    body: { client_id: clientId, oauth_query: oauthQuery },
  })
  const scopes = query
    .get("scope")!
    .split(/\s+/)
    .filter(Boolean)
    .map((scope) => pluginOAuthScopeSchema.parse(scope))
  if (!hasPluginScope(scopes))
    throw new Error("Faltan permisos para acceder a Luca Plan")
  return { clientId, scopes, clientName: client.client_name ?? null }
}
