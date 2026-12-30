export const PLUGIN_SCOPES = [
  "finance:read",
  "finance:write",
  "bank_notices:read",
  "bank_notices:evidence",
  "bank_notices:manage",
] as const
export const PLUGIN_OAUTH_SCOPES = [
  "openid",
  "email",
  "offline_access",
  ...PLUGIN_SCOPES,
] as const
export type PluginScope = (typeof PLUGIN_SCOPES)[number]

export function hasPluginScope(scopes: readonly string[]) {
  return PLUGIN_SCOPES.some((scope) => scopes.includes(scope))
}

export type PluginActor = {
  userId: string
  clientId: string
  scopes: readonly string[]
}

export type PluginJsonValue =
  | null
  | boolean
  | number
  | string
  | PluginJsonValue[]
  | { [key: string]: PluginJsonValue }

export const PLUGIN_OPERATION_STATUSES = [
  "pending",
  "completed",
  "failed",
  "uncertain",
] as const
export type PluginOperationStatus = (typeof PLUGIN_OPERATION_STATUSES)[number]

export type PluginOperationKey = {
  userId: string
  clientId: string
  operationId: string
}

export type PluginOperation = PluginOperationKey & {
  toolName: string
  inputHash: string
  status: PluginOperationStatus
  result: PluginJsonValue
  createdAt: Date
  updatedAt: Date
  finishedAt: Date | null
}

export type PluginOperationClaim =
  | { claimed: true; operation: PluginOperation }
  | { claimed: false; operation: PluginOperation }

export interface PluginOperationStore {
  claim(
    input: PluginOperationKey & { toolName: string; inputHash: string }
  ): Promise<PluginOperationClaim>
  get(key: PluginOperationKey): Promise<PluginOperation | null>
  finish(
    key: PluginOperationKey,
    outcome: {
      status: Exclude<PluginOperationStatus, "pending">
      result: PluginJsonValue
    }
  ): Promise<boolean>
  release(key: PluginOperationKey): Promise<void>
}

export type PluginPage<T> = {
  items: T[]
  nextOffset: number | null
}
