ALTER TABLE "email_mailbox"
  ADD COLUMN "readingMode" TEXT NOT NULL DEFAULT 'rules',
  ADD COLUMN "lunaSince" TIMESTAMP(3),
  ADD COLUMN "transfersSince" TIMESTAMP(3),
  ADD CONSTRAINT "email_mailbox_readingMode_check"
    CHECK ("readingMode" IN ('rules', 'luna', 'both'));

CREATE TABLE "email_notice_read" (
  "id" TEXT NOT NULL,
  "mailboxId" TEXT NOT NULL,
  "messageKey" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "senderBank" TEXT NOT NULL,
  "targetBank" TEXT,
  "last4" TEXT,
  "amount" TEXT,
  "currency" TEXT,
  "date" DATE,
  "receivedAt" TIMESTAMP(3) NOT NULL,
  "dismissedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "email_notice_read_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "email_notice_read_mailboxId_fkey"
    FOREIGN KEY ("mailboxId") REFERENCES "email_mailbox"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "email_notice_read_mailboxId_messageKey_key"
  ON "email_notice_read"("mailboxId", "messageKey");

CREATE INDEX "email_notice_read_mailboxId_dismissedAt_receivedAt_idx"
  ON "email_notice_read"("mailboxId", "dismissedAt", "receivedAt");
