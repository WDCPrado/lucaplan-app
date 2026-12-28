import type { FirstAdminRepository } from "../../domain/user/user.domain.ts"

export function assignFirstAdmin(repo: FirstAdminRepository, userId: string): Promise<boolean> {
  return repo.promoteIfOnlyUser(userId)
}
