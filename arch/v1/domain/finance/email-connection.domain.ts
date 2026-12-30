

export const CONNECTION_METHODS = ["email"] as const
export type ConnectionMethod = (typeof CONNECTION_METHODS)[number]

export const EMAIL_MAILBOX_STATUSES = [
  "active",
  "reauth_required",
  "error",
] as const
export type EmailMailboxStatus = (typeof EMAIL_MAILBOX_STATUSES)[number]

export const EMAIL_LINK_STATUSES = [
  "pending_setup",
  "active",
] as const
export type EmailLinkStatus = (typeof EMAIL_LINK_STATUSES)[number]

export type EmailMailbox = Partial<import("./mailbox-reading.ts").ReadingPreference> & {
  id: string
  userId: string
  emailProvider: string
  emailAddress: string
  status: EmailMailboxStatus
  createdAt: Date
  deltaLink: string | null
  subscriptionId: string | null
  subscriptionExpiresAt: Date | null
  lastSyncedAt: Date | null
  lastError: string | null
  discardedCount: number
}

export type EmailBankLink = {
  id: string
  mailboxId: string
  userId: string
  bankProvider: string
  label: string | null
  bankId: string | null
  status: EmailLinkStatus
  createdAt: Date
  sourceChangedAt?: Date | null
  suggestedSince?: Date | null
  replaySince?: Date | null
  suggestedMailboxId?: string | null
  skippedCount: number
  lastBalanceReconciledAt: Date | null
}

export type EmailBankLinkWithMailbox = EmailBankLink & { mailbox: EmailMailbox }

export type BankEmailMessage = {
  id: string
  internetMessageId: string | null
  from: string
  subject: string
  receivedAt: Date
  htmlBody: string
}


export type NoticeCandidate = {
  header: Pick<BankEmailMessage, "id" | "internetMessageId" | "receivedAt" | "from" | "subject">
  read(): Promise<BankEmailMessage | null>
}

export type ReadProgress = { read: number; total: number }

export type MailReadGuard = () => Promise<void>

export type MailFilter = (metadata: Pick<BankEmailMessage, "from" | "subject" | "receivedAt"> &
  Partial<Pick<BankEmailMessage, "id" | "internetMessageId">>) => boolean

export interface BankMailProvider {
  listNoticeCandidates?(
    mailboxId: string,
    since: Date,
    until: Date,
    senders: string[],
    accepts: MailFilter,
    guard?: MailReadGuard
  ): Promise<NoticeCandidate[]>
  listTransferMessages?(
    mailboxId: string,
    since: Date,
    until: Date,
    senders: string[],
    accepts: MailFilter,
    guard?: MailReadGuard
  ): Promise<BankEmailMessage[]>
  listMessagesSince(
    mailboxId: string,
    since: Date,
    until?: Date,
    senders?: string[],
    onProgress?: (progress: ReadProgress) => void,
    accepts?: MailFilter,
    guard?: MailReadGuard
  ): Promise<BankEmailMessage[]>
  lastMessageDate(
    mailboxId: string,
    senders: string[],
    since: Date,
    until: Date
  ): Promise<Date | null>
  startDelta(mailboxId: string, since: Date): Promise<string>
  runDelta(
    mailboxId: string,
    deltaLink: string,
    senders?: string[],
    accepts?: MailFilter
  ): Promise<{ messages: BankEmailMessage[]; deltaLink: string }>
  fetchMessage(
    mailboxId: string,
    messageId: string,
    accepts?: MailFilter
  ): Promise<BankEmailMessage | null>
  ensureSubscription(
    mailboxId: string
  ): Promise<{ subscriptionId: string; expiresAt: Date } | null>
  deleteSubscription(mailboxId: string): Promise<void>
}

export type NewEmailMailbox = {
  userId: string
  emailProvider: string
  emailAddress: string
  refreshToken: string
}

export type EmailMailboxPatch = Partial<{
  emailProvider: string
  refreshToken: string
  status: EmailMailboxStatus
  deltaLink: string | null
  subscriptionId: string | null
  subscriptionExpiresAt: Date | null
  lastSyncedAt: Date | null
  lastError: string | null
  discardedCount: number
}>

export interface EmailMailboxRepository {
  listByUser(userId: string): Promise<EmailMailbox[]>
  findById(id: string): Promise<EmailMailbox | null>
  findByAddress(
    userId: string,
    emailAddress: string,
    emailProvider: string
  ): Promise<EmailMailbox | null>
  findBySubscriptionId(subscriptionId: string): Promise<EmailMailbox | null>
  listForSubscriptionRenewal(before: Date): Promise<EmailMailbox[]>
  create(input: NewEmailMailbox): Promise<EmailMailbox>
  update(id: string, patch: EmailMailboxPatch): Promise<EmailMailbox>
  updateIfState(id: string, expected: Pick<EmailMailbox, "status" | "lastError">,
    patch: Omit<EmailMailboxPatch, "refreshToken">): Promise<boolean>
  delete(id: string): Promise<void>
}

export type NewEmailBankLink = {
  mailboxId: string
  userId: string
  bankProvider: string
  label: string | null
}

export type EmailBankLinkPatch = Partial<{
  label: string | null
  bankId: string | null
  status: EmailLinkStatus
  skippedCount: number
  lastBalanceReconciledAt: Date | null
}>

export interface EmailBankLinkRepository {
  listByUser(userId: string): Promise<EmailBankLinkWithMailbox[]>
  listByMailbox(mailboxId: string): Promise<EmailBankLink[]>
  findById(id: string): Promise<EmailBankLinkWithMailbox | null>
  create(input: NewEmailBankLink): Promise<EmailBankLink>
  update(id: string, patch: EmailBankLinkPatch): Promise<EmailBankLink>
  delete(id: string): Promise<void>
}

export type EmailSourceChange = {
  linkId: string
  fromMailboxId: string
  toMailboxId: string
}

export interface EmailSourceStore {
  move(userId: string, change: EmailSourceChange): Promise<void>
  suggest(
    userId: string,
    linkId: string,
    fromMailboxId: string,
    toMailboxId: string,
    since: Date
  ): Promise<void>
}

export interface ConnectionMethodRepository {
  activeMethod(
    userId: string,
    bankProvider: string,
    mailboxId: string
  ): Promise<ConnectionMethod | null>
  claim(
    userId: string,
    bankProvider: string,
    mailboxId: string,
    method: ConnectionMethod
  ): Promise<void>
  release(
    userId: string,
    bankProvider: string,
    mailboxId: string,
    method: ConnectionMethod
  ): Promise<void>
}


export class EmailDeltaExpiredError extends Error {
  constructor() {
    super("El estado incremental del correo expiró; hay que reconstruirlo.")
    this.name = "EmailDeltaExpiredError"
  }
}

export class ConnectionMethodConflictError extends Error {
  constructor(bankName = "Ese banco") {
    super(
      `${bankName} ya está conectado desde este correo. Desconéctalo primero para volver a conectar.`
    )
    this.name = "ConnectionMethodConflictError"
  }
}

export class BankAlreadyLinkedError extends Error {
  constructor(bankName = "Ese banco") {
    super(
      `${bankName} ya está conectado desde este correo. Para tenerlo dos veces, conéctalo desde otro correo.`
    )
    this.name = "BankAlreadyLinkedError"
  }
}

export class BankLabelRequiredError extends Error {
  constructor(bankName = "Ese banco") {
    super(
      `${bankName} ya está conectado desde otro correo: ponle una etiqueta para distinguirlos (por ejemplo, "Empresa").`
    )
    this.name = "BankLabelRequiredError"
  }
}

export class EmailConnectionNotFoundError extends Error {
  constructor(message = "No hay una conexión de correo configurada") {
    super(message)
    this.name = "EmailConnectionNotFoundError"
  }
}

export class EmailReauthRequiredError extends Error {
  constructor() {
    super(
      "La autorización del correo expiró o fue revocada. Reconecta tu cuenta."
    )
    this.name = "EmailReauthRequiredError"
  }
}

export class OAuthStateError extends Error {
  constructor() {
    super("Estado OAuth inválido o expirado")
    this.name = "OAuthStateError"
  }
}

export class EmailSetupStateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "EmailSetupStateError"
  }
}

export class ReadingPausedError extends EmailSetupStateError {
  constructor(message: string) {
    super(message)
    this.name = "ReadingPausedError"
  }
}
