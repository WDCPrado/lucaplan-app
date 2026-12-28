import type { IntegrationSettingsRepository } from "../../../domain/integrations/integrations.domain.ts"
import { integrationKey } from "../../../../../lib/integration-settings-schemas.ts"
import { prisma } from "./client.ts"

const PREFIX = "integration:"

export const integrationSettingsRepository: IntegrationSettingsRepository = {
  async list() {
    const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } } })
    return rows.flatMap((r) => {
      const key = integrationKey.safeParse(r.key.slice(PREFIX.length))
      return key.success ? [{ key: key.data, value: r.value, updatedAt: r.updatedAt }] : []
    })
  },
  async save(key, value) {
    await prisma.appSetting.upsert({
      where: { key: PREFIX + key },
      create: { key: PREFIX + key, value },
      update: { value },
    })
  },
  async remove(key) {
    await prisma.appSetting.deleteMany({ where: { key: PREFIX + key } })
  },
}
