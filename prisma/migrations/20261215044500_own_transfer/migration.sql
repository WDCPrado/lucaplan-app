-- AlterTable
ALTER TABLE "transaction" ADD COLUMN     "destinationBank" TEXT,
ADD COLUMN     "destinationHash" TEXT,
ADD COLUMN     "destinationLast4" TEXT,
ADD COLUMN     "destinationRutHash" TEXT,
ADD COLUMN     "transferSkipped" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "own_transfer_target" (
    "userId" TEXT NOT NULL,
    "bankKey" TEXT NOT NULL,
    "numberHash" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "accountId" TEXT,

    CONSTRAINT "own_transfer_target_pkey" PRIMARY KEY ("userId","bankKey","numberHash")
);

-- CreateIndex
CREATE UNIQUE INDEX "own_transfer_target_accountId_key" ON "own_transfer_target"("accountId");

-- AddForeignKey
ALTER TABLE "own_transfer_target" ADD CONSTRAINT "own_transfer_target_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "own_transfer_target" ADD CONSTRAINT "own_transfer_target_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "financial_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

