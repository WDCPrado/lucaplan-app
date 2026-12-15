BEGIN;

ALTER TABLE "email_bank_link"
    ADD COLUMN "sourceChangedAt" TIMESTAMP(3),
    ADD COLUMN "suggestedMailboxId" TEXT;

CREATE INDEX "email_bank_link_mailboxId_bankProvider_idx"
    ON "email_bank_link" ("mailboxId", "bankProvider");

CREATE UNIQUE INDEX "email_bank_link_mailboxId_bankProvider_pending_key"
    ON "email_bank_link" ("mailboxId", "bankProvider")
    WHERE "status" = 'pending_setup';

DROP INDEX "email_bank_link_mailboxId_bankProvider_key";

COMMIT;
