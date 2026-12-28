
import type { Role } from "../authorization/authorization.domain.ts"

export type User = {
  id: string
  email: string
  name: string
  role: Role
  banned: boolean
}

export interface UserRepository {
  findById(id: string): Promise<User | null>
  listByEmailDomain(domain: string, take: number): Promise<User[]>
  setRole(id: string, role: Role): Promise<User>
  setBanned(id: string, banned: boolean): Promise<User>
}

export interface FirstAdminRepository {
  promoteIfOnlyUser(id: string): Promise<boolean>
}

export class UserNotFoundError extends Error {
  constructor(id: string) {
    super(`Usuario no encontrado: ${id}`)
    this.name = "UserNotFoundError"
  }
}

export class SelfTargetError extends Error {
  constructor(action: string) {
    super(`No puedes ${action} tu propia cuenta`)
    this.name = "SelfTargetError"
  }
}
