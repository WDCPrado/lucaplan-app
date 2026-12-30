import { PLUGIN_SCOPES } from "../../../../../arch/v1/domain/plugin/plugin.domain.ts"
import { getPluginConfig } from "../../../../../arch/v1/infrastructure/auth/plugin-config.ts"

export function GET() {
  try {
    const config = getPluginConfig()
    return Response.json(
      {
        resource: config.resource,
        authorization_servers: [config.issuer],
        scopes_supported: [...PLUGIN_SCOPES, "offline_access"],
        bearer_methods_supported: ["header"],
        resource_name: "Luca Plan",
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch {
    return Response.json(
      { error: "El plugin no está configurado." },
      { status: 503 }
    )
  }
}
