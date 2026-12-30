import {
  issueLabel,
  type NoticeCorrection,
} from "../../../../lib/mailbox-reading-schemas.ts"
import { isAmbiguousReading } from "../../domain/finance/mailbox-reading.ts"
import type { PluginToolInput } from "../../../../lib/schemas/plugin.ts"
import {
  EmailConnectionNotFoundError,
  type EmailBankLinkWithMailbox,
} from "../../domain/finance/email-connection.domain.ts"
import {
  assertReading,
  type EmailConnectionDeps,
} from "../finance-use-cases/email-connection-use-cases.ts"
import {
  readingPermissionVersion,
  verifyPermission,
} from "../finance-use-cases/mailbox-intake.ts"
import { reviewMailboxNotice } from "../finance-use-cases/mailbox-notice-review.ts"
import {
  changeMailboxReading,
  lunaAvailable,
  lunaEnabled,
} from "../finance-use-cases/mailbox-reading-use-cases.ts"
import { transferIssuers } from "../finance-use-cases/transfer-notice.ts"
import { PluginAuthenticationError } from "./plugin-auth-use-cases.ts"
import { PluginRejection } from "./plugin-tools.ts"

type Choice = PluginToolInput<"lucaplan_revisar_aviso">
type Action =
  | { action: "inspect" }
  | { action: "retry" }
  | { action: "dismiss"; clearOnly?: boolean }
  | ({ action: "correct" } & NoticeCorrection)

export async function authorizedNoticeSources(
  deps: EmailConnectionDeps,
  userId: string
) {
  await assertReading(deps, userId)
  const groups = new Map<string, EmailBankLinkWithMailbox[]>()
  for (const link of await deps.links.listByUser(userId)) {
    if (
      link.userId !== userId ||
      link.mailbox.userId !== userId ||
      link.mailboxId !== link.mailbox.id ||
      link.mailbox.status !== "active" ||
      link.status !== "active" ||
      !link.bankId
    )
      continue
    const group = groups.get(link.mailboxId) ?? []
    group.push(link)
    groups.set(link.mailboxId, group)
  }
  return [...groups.values()].map((links) => {
    const mailbox = links[0].mailbox
    const linkedSenders = transferIssuers
      .filter((issuer) => links.some((l) => l.bankProvider === issuer.key))
      .map((issuer) => issuer.name)
    const transferSenders = mailbox.transfersSince
      ? transferIssuers.map((issuer) => issuer.name)
      : []
    return {
      mailbox,
      links,
      linkedSenders,
      transferSenders,
      senders: mailbox.transfersSince ? transferSenders : linkedSenders,
      permissionVersion: readingPermissionVersion(mailbox, links),
    }
  })
}

function canRead(
  source: { linkedSenders: string[]; transferSenders: string[] },
  senderBank: string,
  incomingTransfer = false
) {
  return (
    source.linkedSenders.includes(senderBank) ||
    (incomingTransfer && source.transferSenders.includes(senderBank))
  )
}

export async function listPendingNotices(
  deps: EmailConnectionDeps,
  userId: string,
  page: PluginToolInput<"lucaplan_listar_avisos_pendientes">
) {
  const sources = await authorizedNoticeSources(deps, userId)
  const store = deps.store.readings
  if (!store?.pendingPage)
    throw new PluginRejection("No está disponible la revisión de avisos.")
  const { pending, pendingCount: total } = await store.pendingPage(
    userId,
    sources.map(({ mailbox, linkedSenders, transferSenders }) => ({
      mailboxId: mailbox.id,
      linkedSenders,
      transferSenders,
    })),
    page
  )
  const available =
    sources.some(({ mailbox }) => lunaEnabled(mailbox)) &&
    (await lunaAvailable(deps))
  await Promise.all(
    sources.map(({ mailbox, links }) => verifyPermission(deps, mailbox, links))
  )
  const items = pending.map(
    ({ mailboxId, incomingTransfer, summary: { id, ...row } }) => {
      const source = sources.find((s) => s.mailbox.id === mailboxId)
      if (!source || !canRead(source, row.senderBank, incomingTransfer))
        throw new EmailConnectionNotFoundError()
      return {
        ...row,
        noticeId: id,
        revision: row.revision ?? 0,
        permissionVersion: source.permissionVersion,
        amount: row.amount === null ? null : Number(row.amount),
        explanations: (row.corrected
          ? ["corrected"]
          : row.issues?.length
            ? row.issues
            : [row.reason]
        ).map(issueLabel),
        canRetryWithLuna: available && lunaEnabled(source.mailbox),
        lunaContext: !!source.mailbox.lunaContextSince,
      }
    }
  )
  const nextOffset = page.offset + items.length
  return {
    items,
    total,
    hasMore: nextOffset < total,
    nextOffset: nextOffset < total ? nextOffset : null,
  }
}

export async function managePendingNotice(
  deps: EmailConnectionDeps,
  userId: string,
  input: Choice & Action
) {
  try {
    return await manageNotice(deps, userId, input)
  } catch (error) {
    if (input.action === "dismiss" && error instanceof PluginAuthenticationError)
      throw new PluginRejection(
        "Se retiró la autorización del asistente. Vuelve a conectar Luca Plan"
      )
    throw error
  }
}

async function manageNotice(
  deps: EmailConnectionDeps,
  userId: string,
  input: Choice & Action
) {
  const source = (await authorizedNoticeSources(deps, userId)).find(
    (s) => s.permissionVersion === input.permissionVersion
  )
  if (!source)
    throw new PluginRejection(
      "Cambió el permiso o la conexión. Vuelve a listar los avisos."
    )
  const mailboxId = source.mailbox.id
  const notice = await deps.store.readings?.getPending?.(
    userId,
    mailboxId,
    input.noticeId
  )
  if (
    !notice ||
    !canRead(source, notice.senderBank, notice.incomingTransfer) ||
    notice.revision !== input.revision
  )
    throw new PluginRejection(
      "El aviso cambió o ya no está disponible. Vuelve a listar los pendientes."
    )
  const { noticeId, revision, permissionVersion } = input
  if (input.action === "dismiss") {
    if (input.clearOnly && isAmbiguousReading(notice))
      throw new PluginRejection(
        "El aviso tiene datos contradictorios o incompletos. Revísalo y resuélvelo de a uno"
      )
    await changeMailboxReading(deps, userId, {
      mailboxId,
      dismissId: noticeId,
      revision,
      permissionVersion,
    })
    return { noticeId, dismissed: true }
  }
  let requested = false
  const review = await reviewMailboxNotice(
    deps,
    userId,
    { ...input, mailboxId },
    () => {
      requested = true
    }
  ).catch((error: unknown) => {
    if (requested) throw new Error("No se pudo confirmar la lectura de Luna.")
    throw error
  })
  if ("ok" in review) return { noticeId, corrected: true }
  return {
    noticeId,
    ...review,
    explanations: review.issues.map(issueLabel),
    previousExplanations: review.previousIssues?.map(issueLabel) ?? [],
    saved: false,
  }
}
