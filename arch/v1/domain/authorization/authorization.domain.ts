
export const ROLES = ["ADMIN", "USER", "PREMIUM"] as const
export type Role = (typeof ROLES)[number]

export const PERMISSIONS = {
  user: ["read", "update", "delete", "setRole", "ban"],
  premium: ["access"],
  integrations: ["read", "update"],
} as const

export type Resource = keyof typeof PERMISSIONS
export type Action<R extends Resource = Resource> =
  (typeof PERMISSIONS)[R][number]

type Policy = { [R in Resource]?: readonly Action<R>[] }

const POLICY: Record<Role, Policy> = {
  ADMIN: {
    user: PERMISSIONS.user,
    premium: PERMISSIONS.premium,
    integrations: PERMISSIONS.integrations,
  },
  USER: {},
  PREMIUM: { premium: ["access"] },
}

export function can<R extends Resource>(
  role: Role,
  resource: R,
  action: Action<R>
): boolean {
  const allowed = POLICY[role][resource] as readonly string[] | undefined
  return allowed?.includes(action) ?? false
}


export type Actor = { userId: string; role: Role }

export interface SessionPort {
  getActor(headers: Headers): Promise<Actor | null>
}


export class UnauthenticatedError extends Error {
  constructor() {
    super("No autenticado")
    this.name = "UnauthenticatedError"
  }
}

export class ForbiddenError extends Error {
  constructor(resource: Resource, action: string) {
    super(`Prohibido: no puedes '${action}' sobre '${resource}'`)
    this.name = "ForbiddenError"
  }
}
