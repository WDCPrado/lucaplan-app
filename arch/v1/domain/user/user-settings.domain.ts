export interface UserSettingRepository {
  list(userId: string): Promise<Record<string, string>>
  upsert(userId: string, values: Record<string, string>): Promise<void>
}
