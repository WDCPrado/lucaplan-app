ALTER TABLE "email_notice_read"
  ADD COLUMN "issues" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "correctedAccountId" TEXT;
