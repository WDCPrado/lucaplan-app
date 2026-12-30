export const POLICY_CHANGED_AT = "2026-12-30T18:00:00.000Z"

export function showsPolicyNotice(createdAt: Date, seen: string | undefined): boolean {
  return createdAt.getTime() < Date.parse(POLICY_CHANGED_AT) && seen !== POLICY_CHANGED_AT
}
