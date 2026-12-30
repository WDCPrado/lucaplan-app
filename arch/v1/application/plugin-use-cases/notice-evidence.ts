import { createHash } from "node:crypto"
import { startOfMailDay } from "../../../shared/mail-history.ts"
import { todayKey } from "../../../shared/today.ts"
import type { PluginToolInput } from "../../../../lib/schemas/plugin.ts"
import { NOTICE_EVIDENCE_HISTORY_DAYS } from "../../domain/plugin/bank-notice.domain.ts"
import {
  EmailSetupStateError,
  type BankEmailMessage,
  type NoticeCandidate,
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
import { listHistoryCandidates } from "../finance-use-cases/mailbox-reading-use-cases.ts"
import { PluginRejection } from "./plugin-tools.ts"
import { assertNoticeRange } from "./bank-notices.ts"
import { authorizedNoticeSources } from "./pending-notices.ts"

type EvidencePage = PluginToolInput<"lucaplan_leer_evidencia_avisos">

function groupByNotice(candidates: NoticeCandidate[]) {
  const groups = new Map<string, NoticeCandidate[]>()
  for (const candidate of candidates) {
    const id = messageIdentity(candidate.header)
    const group = groups.get(id) ?? []
    group.push(candidate)
    groups.set(id, group)
  }
  return [...groups.entries()]
    .map(([id, copies]) => {
      copies.sort((a, b) => +b.header.receivedAt - +a.header.receivedAt)
      return { id, copies, header: copies[0].header }
    })
    .sort(
      (a, b) =>
        +b.header.receivedAt - +a.header.receivedAt || a.id.localeCompare(b.id)
    )
}

async function readCopy(candidate: NoticeCandidate) {
  const { header } = candidate
  try {
    const item = await candidate.read()
    if (
      !item ||
      item.id !== header.id ||
      item.internetMessageId !== header.internetMessageId ||
      +item.receivedAt !== +header.receivedAt ||
      item.from !== header.from ||
      item.subject !== header.subject
    )
      return null
    return item
  } catch (error) {
    if (error instanceof EmailSetupStateError) throw error
    return null
  }
}

export async function listNoticeEvidence(
  deps: EmailConnectionDeps,
  userId: string,
  page: EvidencePage,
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
  const candidates: NoticeCandidate[] = []
  const unavailableBanks = new Set<string>()
  for (const { mailbox, links, senders } of sources) {
    await verifyPermission(deps, mailbox, links)
    try {
      candidates.push(
        ...(await listHistoryCandidates(deps, mailbox, links, since, until))
      )
    } catch (error) {
      if (error instanceof EmailSetupStateError) throw error
      await verifyPermission(deps, mailbox, links)
      for (const name of senders) unavailableBanks.add(name)
    }
  }
  const unique = groupByNotice(candidates)
  const versions = sources
    .map(({ permissionVersion }) => permissionVersion)
    .sort()
  const cursorOf = ({ id, header }: (typeof unique)[number]) =>
    createHash("sha256")
      .update(
        JSON.stringify([page.from, page.to, versions, id, header.receivedAt])
      )
      .digest("hex")
  const start = page.cursor
    ? unique.findIndex((group) => cursorOf(group) === page.cursor) + 1
    : page.offset
  if (page.cursor && !start)
    throw new PluginRejection(
      "Los avisos o los permisos cambiaron. Vuelve a consultar desde la primera página."
    )
  const end = start + page.limit
  const groups = unique.slice(start, end)
  const items = await Promise.all(
    groups.map(async ({ copies, header }) => {
      const sender = transferIssuer(header) ?? routeEmail(header, deps.registry)
      if (!sender) throw new PluginRejection("El emisor ya no está autorizado.")
      const bodies = await Promise.all(copies.map(readCopy))
      const messages = bodies.filter((item): item is BankEmailMessage => !!item)
      const incomplete = messages.length !== copies.length
      if (incomplete) unavailableBanks.add(sender.name)
      const [copy] = groupMailCopies(messages, (message) => message)
      return {
        senderBank: sender.name,
        receivedAt: header.receivedAt.toISOString(),
        conflict: copy?.conflict ?? false,
        reading:
          incomplete || !copy || copy.conflict
            ? null
            : noticeEvidence(copy.item, sender.key),
      }
    })
  )
  await Promise.all(
    sources.map(({ mailbox, links }) => verifyPermission(deps, mailbox, links))
  )
  return {
    items,
    total: unique.length,
    hasMore: end < unique.length,
    nextOffset: end < unique.length ? end : null,
    nextCursor: end < unique.length ? cursorOf(unique[end - 1]) : null,
    unavailableBanks: [...unavailableBanks],
    authorizedBanks: [...new Set(sources.flatMap((source) => source.senders))],
  }
}
