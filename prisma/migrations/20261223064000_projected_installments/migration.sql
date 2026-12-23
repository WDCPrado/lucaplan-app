ALTER TABLE "installment_plan" ADD COLUMN "projected" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "projectedRecurringId" TEXT,
ADD COLUMN "projectedRecurringKey" TEXT;
CREATE UNIQUE INDEX "installment_plan_projectedRecurringId_projectedRecurringKey_key" ON "installment_plan"("projectedRecurringId", "projectedRecurringKey");
