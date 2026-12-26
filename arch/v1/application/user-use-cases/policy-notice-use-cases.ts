import { POLICY_CHANGED_AT, showsPolicyNotice } from "../../domain/privacy/policy-notice.domain.ts"
import type { UserSettingRepository } from "../../domain/user/user-settings.domain.ts"

const KEY = "policy_notice_seen"
type Deps = { userSettings: UserSettingRepository }

export async function pendingPolicyNotice(deps: Deps, userId: string, createdAt: Date): Promise<boolean> {
  return showsPolicyNotice(createdAt, (await deps.userSettings.list(userId))[KEY])
}

export async function dismissPolicyNotice(deps: Deps, userId: string): Promise<void> {
  await deps.userSettings.upsert(userId, { [KEY]: POLICY_CHANGED_AT })
}
