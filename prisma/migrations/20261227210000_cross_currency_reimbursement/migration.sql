-- amount sigue en la moneda del gasto. Estas columnas solo se llenan si el abono está en otra moneda.
ALTER TABLE "expense_reimbursement"
  ADD COLUMN "creditAmount" DECIMAL(18,2),
  ADD COLUMN "clpPerUsd" DECIMAL(18,6),
  ADD COLUMN "rateDate" DATE,
  ADD CONSTRAINT "expense_reimbursement_conversion_check" CHECK (
    num_nonnulls("creditAmount", "clpPerUsd", "rateDate") IN (0, 3)
    AND ("creditAmount" IS NULL OR "creditAmount" > 0)
    AND ("clpPerUsd" IS NULL OR "clpPerUsd" > 0)
  );
