ALTER TABLE "email_notice_read" ADD COLUMN "incomingTransfer" BOOLEAN NOT NULL DEFAULT false;

UPDATE "email_notice_read"
SET "incomingTransfer" = true
WHERE "reason" IN ('credit', 'order')
   OR ("reason" = 'unmatched' AND 'unmatched' = ANY("issues"))
   OR ("reason" IN ('incomplete', 'conflict') AND "issues" && ARRAY['banks', 'sections', 'account', 'bank', 'state']::TEXT[])
   OR "senderBank" IN ('BCI', 'Banco Falabella', 'Santander', 'Tapp (Caja Los Andes)');
