import type { PluginActor } from "./plugin.domain.ts"

export interface PluginActorVerifier {
  verify(bearerToken: string): Promise<PluginActor>
}

export type PluginConnection = {
  id: string
  clientId: string
  clientName: string | null
  scopes: string[]
  createdAt: Date
  updatedAt: Date
}

export interface PluginConnectionStore {
  list(userId: string): Promise<PluginConnection[]>
  revoke(userId: string, connectionId: string): Promise<boolean>
}
