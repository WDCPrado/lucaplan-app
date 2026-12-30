CREATE TABLE "third_party_fund" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "party" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "third_party_fund_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "third_party_fund_userId_accountId_idx" ON "third_party_fund"("userId", "accountId");
ALTER TABLE "third_party_fund" ADD CONSTRAINT "third_party_fund_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "financial_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "third_party_fund" ADD CONSTRAINT "third_party_fund_currency_check" CHECK ("currency" IN ('CLP', 'USD'));

CREATE TABLE "third_party_entry" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "fundId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "transactionId" TEXT,
  "kind" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "date" DATE NOT NULL,
  "description" TEXT NOT NULL,
  "evidence" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "previous" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  CONSTRAINT "third_party_entry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "third_party_entry_kind_check" CHECK ("kind" IN ('received', 'returned', 'spent')),
  CONSTRAINT "third_party_entry_channel_check" CHECK ("channel" IN ('app', 'assistant')),
  CONSTRAINT "third_party_entry_amount_positive" CHECK ("amount" > 0),
  CONSTRAINT "third_party_entry_void_reason_check" CHECK (("voidedAt" IS NULL) = ("voidReason" IS NULL)),
  CONSTRAINT "third_party_entry_active_movement_check" CHECK ("transactionId" IS NOT NULL OR "voidedAt" IS NOT NULL)
);
CREATE INDEX "third_party_entry_fundId_idx" ON "third_party_entry"("fundId");
CREATE INDEX "third_party_entry_transactionId_idx" ON "third_party_entry"("transactionId");
CREATE UNIQUE INDEX "third_party_entry_active_transaction_key" ON "third_party_entry"("transactionId") WHERE "voidedAt" IS NULL;
ALTER TABLE "third_party_entry" ADD CONSTRAINT "third_party_entry_fundId_fkey"
  FOREIGN KEY ("fundId") REFERENCES "third_party_fund"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "third_party_entry" ADD CONSTRAINT "third_party_entry_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "financial_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "third_party_entry" ADD CONSTRAINT "third_party_entry_transactionId_fkey"
  FOREIGN KEY ("transactionId") REFERENCES "transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "transaction" DROP CONSTRAINT "transaction_internalKind_check";
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_internalKind_check"
  CHECK ("internalKind" IN ('overdraft_draw', 'overdraft_payment', 'own_transfer', 'card_payment', 'installment_source', 'third_party'));

CREATE FUNCTION protect_third_party_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.amount, NEW.currency, NEW.direction, NEW.status, NEW."isInternal", NEW."accountId", NEW."userId")
     IS DISTINCT FROM
     (OLD.amount, OLD.currency, OLD.direction, OLD.status, OLD."isInternal", OLD."accountId", OLD."userId")
     AND EXISTS (SELECT 1 FROM "third_party_entry" WHERE "transactionId" = OLD.id AND "voidedAt" IS NULL AND "kind" = 'spent') THEN
    RAISE EXCEPTION 'THIRD_PARTY_PROTECTED: Quita el pago del fondo de terceros antes de cambiarlo';
  END IF;
  IF (NEW.amount, NEW.currency, NEW.direction, NEW.status, NEW."isInternal", NEW."internalKind", NEW."creditKind",
      NEW."accountId", NEW."userId", NEW."categoryId", NEW."incomeSourceId", NEW."recurringTemplateId", NEW."installmentItemId")
     IS DISTINCT FROM
     (OLD.amount, OLD.currency, OLD.direction, OLD.status, OLD."isInternal", OLD."internalKind", OLD."creditKind",
      OLD."accountId", OLD."userId", OLD."categoryId", OLD."incomeSourceId", OLD."recurringTemplateId", OLD."installmentItemId")
     AND EXISTS (SELECT 1 FROM "third_party_entry" WHERE "transactionId" = OLD.id AND "voidedAt" IS NULL AND "kind" <> 'spent') THEN
    RAISE EXCEPTION 'THIRD_PARTY_PROTECTED: Quita el movimiento del fondo de terceros antes de cambiarlo';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_third_party_movement BEFORE UPDATE ON "transaction"
  FOR EACH ROW EXECUTE FUNCTION protect_third_party_movement();
