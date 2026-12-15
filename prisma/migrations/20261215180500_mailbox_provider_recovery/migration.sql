BEGIN;

-- Una misma dirección puede autorizarse en ambos proveedores sin trasladar
-- implícitamente todos sus bancos ni mezclar credenciales.
CREATE UNIQUE INDEX "email_mailbox_userId_emailProvider_emailAddress_key"
  ON "email_mailbox"("userId", "emailProvider", "emailAddress");
DROP INDEX "email_mailbox_userId_emailAddress_key";

ALTER TABLE "email_bank_link"
  ADD COLUMN "suggestedSince" TIMESTAMP(3),
  ADD COLUMN "replaySince" TIMESTAMP(3);

COMMIT;
