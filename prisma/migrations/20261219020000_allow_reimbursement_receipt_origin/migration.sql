-- A receipt records the reimbursement without reconciling bank balances.
ALTER TABLE "transaction"
  DROP CONSTRAINT "transaction_origin_check",
  ADD CONSTRAINT "transaction_origin_check"
    CHECK ("origin" IN ('email', 'statement', 'system', 'legacy', 'receipt'));
