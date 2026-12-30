import { startOfMailDay } from "../../../shared/mail-history.ts"
import { todayKey } from "../../../shared/today.ts"
import type { PluginToolInput } from "../../../../lib/schemas/plugin.ts"
import { NOTICE_EVIDENCE_HISTORY_DAYS } from "../../domain/plugin/bank-notice.domain.ts"
import {
  EmailSetupStateError,
  type BankEmailMessage,
} from "../../domain/finance/email-connection.domain.ts"
import type { EmailConnectionDeps } from "../finance-use-cases/email-connection-use-cases.ts"
import {
  groupMailCopies,
  messageIdentity,
} from "../finance-use-cases/bank-email-map.ts"
import { routeEmail } from "../finance-use-cases/bank-email-registry.ts"
import { transferIssuer } from "../finance-use-cases/transfer-notice.ts"
import { noticeEvidence } from "../finance-use-cases/luna-email-reader.ts"
import { verifyPermission } from "../finance-use-cases/mailbox-intake.ts"
import { listHistoryMessages } from "../finance-use-cases/mailbox-reading-use-cases.ts"
import { PluginRejection } from "./plugin-tools.ts"
import { assertNoticeRange } from "./bank-notices.ts"
import { authorizedNoticeSources } from "./pending-notices.ts"

export async function listNoticeEvidence(
  deps: EmailConnectionDeps,
  userId: string,
  page: PluginToolInput<"lucaplan_leer_evidencia_avisos">,
  now = new Date()
) {
  assertNoticeRange(page, todayKey(now), NOTICE_EVIDENCE_HISTORY_DAYS)
  const since = startOfMailDay(page.from)
  const nextDay = new Date(page.to)
  nextDay.setUTCDate(nextDay.getUTCDate() + 1)
  const until = new Date(
    Math.min(+now + 1, +startOfMailDay(nextDay.toISOString().slice(0, 10)))
  )
  const sources = await authorizedNoticeSources(deps, userId)
  const messages: BankEmailMessage[] = []
  const unavailableBanks = new Set<string>()
  for (const { mailbox, links, senders } of sources) {
    await verifyPermission(deps, mailbox, links)
    try {
      const batch = await listHistoryMessages(
        deps,
        mailbox,
        links,
        since,
        until,
        "all"
      )
      messages.push(...batch)
    } catch (error) {
      if (error instanceof EmailSetupStateError) throw error
      await verifyPermission(deps, mailbox, links)
      for (const name of senders) unavailableBanks.add(name)
    }
  }
  const unique = groupMailCopies(messages, (message) => message).sort(
    ({ item: a }, { item: b }) =>
      +b.receivedAt - +a.receivedAt ||
      messageIdentity(a).localeCompare(messageIdentity(b))
  )
  const end = page.offset + page.limit
  const items = unique.slice(page.offset, end).map(({ item, conflict }) => {
    const sender = transferIssuer(item) ?? routeEmail(item, deps.registry)
    if (!sender) throw new PluginRejection("El emisor ya no está autorizado.")
    return {
      senderBank: sender.name,
      receivedAt: item.receivedAt.toISOString(),
      conflict,
      reading: conflict ? null : noticeEvidence(item, sender.key),
    }
  })
  await Promise.all(
    sources.map(({ mailbox, links }) => verifyPermission(deps, mailbox, links))
  )
  return {
    items,
    total: unique.length,
    hasMore: end < unique.length,
    nextOffset: end < unique.length ? end : null,
    unavailableBanks: [...unavailableBanks],
    authorizedBanks: [...new Set(sources.flatMap((source) => source.senders))],
  }
}
